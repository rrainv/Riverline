#!/usr/bin/env python3
"""Two-part turn network: a deep board encoder that runs once per solve, a small part that runs every pass.

A flop solve asks for the same 49 turn boards thousands of times; only the two ranges and the stack
depth change. `TurnSplitNet` keeps everything that depends on the board and a hand in an encoder and
leaves a pass three cheap steps:

    pool   = range @ keys[board]            what each range looks like on this board
    coef   = context(pool_oop, pool_ip, board, scalars)
    values = readout[board] @ coef          then the same exact zero-sum projection as the other nets

The encoder is told exactly where every hand ranks on each river card (`river_places`), so it does not
spend its training on learning which hand beats which.

Trained by distillation: a trained teacher labels fresh range and stack combinations on the GPU, so
the solved shards only supply boards, pots, rake and seed ranges. `--val` is scored against exact labels.
`--exact` adds solved situations with their own values to every step: the questions flop solves really ask.

    python tools/train_turn_split.py --teacher T.pt --train "in/*.rtsd" --val val.rtsd --out split.pt
"""
from __future__ import annotations

import argparse
import glob
import json
import math
import os
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from export_turn_onnx import load_checkpoint
from train_turn_mlp import (
    ABSTRACTION_NAMES,
    C0_ARR,
    C1_ARR,
    NUM_COMBOS,
    PERM_CARD,
    PERM_COMBO,
    SCALAR_OFF,
    TurnCfvBase,
    TurnShardDataset,
    board_canonical_and_stabilizer,
    build_model,
    compute_loss,
)

NUM_SCALARS = 7
BOARD_SCALARS = 2  # paired, max_suit: the last two scalars belong to the board, not to the pass


def _mask_tables():
    """Over 13-bit rank masks: the top 1, 2, 3 and 5 ranks kept, and the best straight's high card (0 = none)."""
    top = {k: np.zeros(8192, np.int64) for k in (1, 2, 3, 5)}
    straight = np.zeros(8192, np.int64)
    for m in range(8192):
        bits = [b for b in range(12, -1, -1) if m >> b & 1]
        for k in top:
            top[k][m] = sum(1 << b for b in bits[:k])
        wheel = (m << 1) | (m >> 12 & 1)  # the ace also plays low
        straight[m] = max((h for h in range(4, 14) if (wheel >> (h - 4)) & 31 == 31), default=0)
    return top, straight


@torch.no_grad()
def river_places(board: torch.Tensor) -> torch.Tensor:
    """`[N,4]` turn boards -> `[N,1326,52]`: the share of hands each hand beats once that river falls.

    Ties count half. All 1,081 hands that miss the five board cards count alike; a hand or river that
    collides with the board or each other is 0.
    """
    dev, N = board.device, board.shape[0]
    top_np, straight_np = _mask_tables()
    top = {k: torch.from_numpy(v).to(dev) for k, v in top_np.items()}
    straight = torch.from_numpy(straight_np).to(dev)
    c0, c1 = (torch.from_numpy(a.astype(np.int64)).to(dev) for a in (C0_ARR, C1_ARR))
    H = len(c0)
    board = board.long()
    river = torch.arange(52, device=dev)
    dead = (board[:, None, None, :] == river[None, None, :, None]).any(3)                                 # [N,1,52]
    dead = dead | (river[None, None] == c0[None, :, None]) | (river[None, None] == c1[None, :, None])
    dead = dead | ((board[:, None, :] == c0[None, :, None]) | (board[:, None, :] == c1[None, :, None])).any(2)[:, :, None]
    # Rank masks per suit: board and river, then the hand.
    bit = lambda c: torch.ones_like(c) << (c // 4)
    suits = torch.zeros(N, H, 52, 4, dtype=torch.int64, device=dev)
    for card in (*(board[:, k, None, None].expand(N, H, 52) for k in range(4)), river[None, None].expand(N, H, 52),
                 c0[None, :, None].expand(N, H, 52), c1[None, :, None].expand(N, H, 52)):
        suits.scatter_add_(3, (card % 4)[..., None], bit(card)[..., None])
    suits = suits * (~dead)[..., None]
    a, b, c, d = suits.unbind(3)
    ranks = a | b | c | d
    two = (a & b) | (a & c) | (a & d) | (b & c) | (b & d) | (c & d)
    three = (a & b & c) | (a & b & d) | (a & c & d) | (b & c & d)
    four = a & b & c & d
    count = sum(((suits >> k) & 1) for k in range(13))
    flush = (suits * (count >= 5)).sum(3)
    score = top[5][ranks]
    put = lambda cond, cat, main, kick: torch.where(cond, (cat << 26) | (main << 13) | kick, score)
    pair1, pair2, trip = top[1][two], top[2][two], top[1][three]
    score = put(two > 0, 1, pair1, top[3][ranks & ~pair1])
    score = put(two != pair1, 2, pair2, top[1][ranks & ~pair2])
    score = put(three > 0, 3, trip, top[2][ranks & ~trip])
    score = put(straight[ranks] > 0, 4, straight[ranks], torch.zeros_like(ranks))
    score = put(flush > 0, 5, torch.zeros_like(ranks), top[5][flush])
    score = put((three > 0) & ((two & ~trip) > 0), 6, trip, top[1][two & ~trip])
    score = put(four > 0, 7, four, top[1][ranks & ~four])
    score = put(straight[flush] > 0, 8, straight[flush], torch.zeros_like(ranks))
    score = torch.where(dead, torch.full_like(score, 1 << 40), score).transpose(1, 2).contiguous()      # [N,52,H]
    order = score.sort(dim=2).values
    below = torch.searchsorted(order, score)
    upto = torch.searchsorted(order, score, right=True)
    place = (below + upto).float() / (2 * 1081)
    return torch.where(dead, torch.zeros((), device=dev), place.transpose(1, 2))


class TurnSplitNet(TurnCfvBase):
    def __init__(self, enc_width: int = 256, rounds: int = 3, keys: int = 256, ctx_width: int = 768, ctx_blocks: int = 2):
        super().__init__(ctx_width, "valid_opp")
        self.cfg = dict(enc_width=enc_width, rounds=rounds, keys=keys, ctx_width=ctx_width, ctx_blocks=ctx_blocks)
        W, K, H = enc_width, keys, ctx_width
        ranks, suits = torch.arange(52) // 4, torch.arange(52) % 4
        self.register_buffer("rank_of", F.one_hot(ranks, 13).float(), persistent=False)
        self.register_buffer("suit_of", F.one_hot(suits, 4).float(), persistent=False)
        c0, c1 = torch.from_numpy(C0_ARR.astype(np.int64)), torch.from_numpy(C1_ARR.astype(np.int64))
        r0, r1, s0, s1 = ranks[c0], ranks[c1], suits[c0], suits[c1]
        for name, v in (("r0", r0), ("r1", r1), ("s0", s0), ("s1", s1)):
            self.register_buffer(name, v, persistent=False)
        hole = torch.cat(
            [F.one_hot(r0, 13), F.one_hot(r1, 13), (r0 == r1).float()[:, None], (s0 == s1).float()[:, None]], dim=1
        ).float()
        self.register_buffer("hole_static", hole, persistent=False)
        self.register_buffer("hole_ranks", (F.one_hot(r0, 13) + F.one_hot(r1, 13)).float(), persistent=False)
        # Encoder: hand on board, with a few rounds of looking at every other hand on that board.
        self.phi = nn.Sequential(nn.Linear(28 + 4 + 13 + 13 + 2 + 52, W), nn.SiLU(), nn.Linear(W, W), nn.SiLU(), nn.Linear(W, W))
        self.board_mlp = nn.Sequential(nn.Linear(13 + 4 + BOARD_SCALARS, W), nn.SiLU(), nn.Linear(W, W))
        self.probe = nn.ModuleList([nn.Linear(W, 8) for _ in range(rounds)])
        self.ctx_mlps = nn.ModuleList(
            [nn.Sequential(nn.Linear(9 * W, W), nn.SiLU(), nn.Linear(W, W)) for _ in range(rounds)]
        )
        self.upd_mlps = nn.ModuleList(
            [nn.Sequential(nn.Linear(2 * W, W), nn.SiLU(), nn.Linear(W, W)) for _ in range(rounds)]
        )
        self.norms = nn.ModuleList([nn.LayerNorm(W) for _ in range(rounds)])
        self.to_keys = nn.Linear(W, K)
        self.to_readout = nn.Linear(W, K)
        # Per pass: both range summaries, the board and the scalars in; one coefficient per readout column out.
        self.pool_norm = nn.LayerNorm(2 * K)
        self.in_proj = nn.Linear(2 * K + W + NUM_SCALARS - BOARD_SCALARS, H)
        self.blocks = nn.ModuleList(
            [nn.Sequential(nn.LayerNorm(H), nn.SiLU(), nn.Linear(H, H), nn.LayerNorm(H), nn.SiLU(), nn.Linear(H, H)) for _ in range(ctx_blocks)]
        )
        self.final_norm = nn.LayerNorm(H)
        self.coef = nn.Linear(H, 2 * K)
        self.skip = nn.Linear(2 * K, 2 * K, bias=False)  # value against a range is close to linear in it
        self.bias = nn.Linear(H, 2)

    def encode(self, board_oh: torch.Tensor, board_scal: torch.Tensor, places: torch.Tensor):
        """`[N,52]`, `[N,2]`, `river_places` -> keys `[N,1326,K]`, readout `[N,1326,K]`, board context `[N,W]`."""
        unb = 1.0 - torch.clamp(board_oh[:, self.c0_idx] + board_oh[:, self.c1_idx], 0.0, 1.0)
        rh, sh = board_oh @ self.rank_of, board_oh @ self.suit_of
        N = board_oh.shape[0]
        matches = torch.stack([rh[:, self.r0], rh[:, self.r1], sh[:, self.s0], sh[:, self.s1]], dim=2)
        occupancy = torch.clamp(rh[:, None, :] + self.hole_ranks[None], 0.0, 1.0)
        feats = torch.cat(
            [
                self.hole_static[None].expand(N, -1, -1), matches, occupancy,
                rh[:, None, :].expand(-1, NUM_COMBOS, -1), board_scal[:, None, :].expand(-1, NUM_COMBOS, -1),
                2 * places - (places > 0).to(places.dtype),  # -1 worst, 1 best, 0 cannot happen
            ],
            dim=2,
        )
        e = self.phi(feats) * unb[:, :, None]
        ctx = self.board_mlp(torch.cat([rh, sh, board_scal], dim=1))
        for probe, ctx_mlp, upd, norm in zip(self.probe, self.ctx_mlps, self.upd_mlps, self.norms):
            # Eight learned weightings of the live hands, so a hand can be placed among the others.
            att = torch.softmax(probe(e).float().masked_fill(unb[:, :, None] == 0, -1e4), dim=1).to(e.dtype)
            pooled = torch.einsum("nhk,nhw->nkw", att, e).flatten(1)
            ctx = ctx + ctx_mlp(torch.cat([pooled, ctx], dim=1))
            e = norm(e + upd(torch.cat([e, ctx[:, None, :].expand(-1, NUM_COMBOS, -1)], dim=2))) * unb[:, :, None]
        return self.to_keys(e) * unb[:, :, None], self.to_readout(e) * unb[:, :, None], ctx, unb

    def context(self, pool_o: torch.Tensor, pool_i: torch.Tensor, board_ctx: torch.Tensor, scal: torch.Tensor):
        """`[B,K]`, `[B,K]`, `[B,W]`, `[B,5]` -> coefficients `[B,2K]`, offsets `[B,2]`, embedding `[B,H]`."""
        pools = torch.cat([pool_o, pool_i], dim=1)
        h = self.in_proj(torch.cat([self.pool_norm(pools), board_ctx, scal], dim=1))
        for blk in self.blocks:
            h = h + blk(h)
        emb = F.silu(self.final_norm(h))
        # Values reach 25 pots; 16-bit sums over hundreds of columns would cost whole percents of the pot.
        with torch.autocast(emb.device.type, enabled=False):
            emb = emb.float()
            return self.coef(emb) + self.skip(pools.float()), self.bias(emb), emb

    def forward_grouped(self, board_oh, x, oop_r, ip_r, places):
        """`N` boards with `L` situations each: x `[N,L,2711]`, ranges `[N,L,1326]`."""
        first = x[:, 0, SCALAR_OFF : SCALAR_OFF + NUM_SCALARS]
        encoded = self.encode(board_oh, first[:, NUM_SCALARS - BOARD_SCALARS :], places)
        return self.passes(*encoded, x[:, :, SCALAR_OFF : SCALAR_OFF + NUM_SCALARS], oop_r, ip_r)

    def passes(self, keys, readout, bctx, unb, scal, oop_r, ip_r):
        """The part that runs every solver pass, on boards already encoded."""
        N, L = scal.shape[0], scal.shape[1]
        o = oop_r / oop_r.sum(2, keepdim=True).clamp_min(1e-8)
        i = ip_r / ip_r.sum(2, keepdim=True).clamp_min(1e-8)
        keys, readout = keys.float(), readout.float()
        with torch.autocast(scal.device.type, enabled=False):
            # Both players in one product: the board tables are larger than any cache, so read them once.
            both = torch.bmm(torch.cat([o, i], dim=1).float(), keys)
            po, pi = both[:, :L].flatten(0, 1), both[:, L:].flatten(0, 1)
        coef, bias, emb = self.context(
            po, pi, bctx[:, None].expand(-1, L, -1).flatten(0, 1), scal[:, :, : NUM_SCALARS - BOARD_SCALARS].flatten(0, 1)
        )
        K = keys.shape[2]
        c = coef.view(N, L, 2, K)
        with torch.autocast(scal.device.type, enabled=False):
            raw = torch.bmm(torch.cat([c[:, :, 0], c[:, :, 1]], dim=1), readout.transpose(1, 2))
            raw_o = raw[:, :L].flatten(0, 1) + bias[:, :1]
            raw_i = raw[:, L:].flatten(0, 1) + bias[:, 1:]
        ub = unb[:, None].expand(-1, L, -1).flatten(0, 1)
        return (*self._project(raw_o, raw_i, scal.flatten(0, 1), oop_r.flatten(0, 1), ip_r.flatten(0, 1), ub, emb), emb)

    def forward(self, x, oop_r, ip_r, unblocked, return_embedding: bool = False, return_rake: bool = False):
        board = x[:, 2 * NUM_COMBOS : 2 * NUM_COMBOS + 52]
        po, pi, rk, emb = self.forward_grouped(board, x[:, None], oop_r[:, None], ip_r[:, None], river_places(board.topk(4, 1).indices))
        return self._pack(po, pi, emb, rk, return_embedding, return_rake)


class GpuSpots:
    """Boards, seed ranges, pots and rake of the shards, held on the GPU; every batch mixes new situations."""

    def __init__(self, paths, device, extra_ranges: str | None = None):
        recs = np.concatenate([np.asarray(m) for m in TurnShardDataset(paths, augment_g=False, allow_unlabelled=True).shards])
        ok = np.isfinite(recs["oop_reach"]).all(1) & np.isfinite(recs["ip_reach"]).all(1)
        recs = recs[ok]
        self.n, self.dev = len(recs), device
        # The networks only know boards in canonical suit order; the teacher returns nonsense on others.
        boards, oop, ip = (np.array(recs[k]) for k in ("board", "oop_reach", "ip_reach"))
        known: dict = {}
        for b in boards:
            if b.tobytes() not in known:
                known[b.tobytes()] = board_canonical_and_stabilizer(b)[0]
        perm = np.array([known[b.tobytes()] for b in boards])
        for p in np.unique(perm):
            k = np.nonzero(perm == p)[0]
            boards[k] = PERM_CARD[p][boards[k]]
            for r in (oop, ip):
                moved = np.empty_like(r[k])
                moved[:, PERM_COMBO[p]] = r[k]
                r[k] = moved
        t = lambda a, d=torch.float32: torch.from_numpy(np.ascontiguousarray(a)).to(device, d)
        self.board = t(boards.astype(np.int64), torch.int64)
        kinds, which = np.unique(np.sort(boards, 1), axis=0, return_inverse=True)
        kinds_t = t(kinds.astype(np.int64), torch.int64)
        self.kind = t(which.reshape(-1).astype(np.int64), torch.int64)
        self.places = torch.cat([river_places(k).half() for k in kinds_t.split(32)])
        self.oop, self.ip = (t(r / np.maximum(r.max(1, keepdims=True), 1e-9), torch.float16) for r in (oop, ip))
        self.pot, self.rake, self.cap = t(recs["pot_bb"]), t(recs["rake_pct"]), t(recs["rake_cap_bb"])
        spr = recs["eff_stack_bb"] / np.maximum(recs["pot_bb"], 1e-6)
        self.spr = (max(float(spr.min()), 0.05), float(spr.max()))
        self.c0, self.c1 = t(C0_ARR.astype(np.int64), torch.int64), t(C1_ARR.astype(np.int64), torch.int64)
        self.pairs = None
        if extra_ranges:
            z = np.load(extra_ranges)  # ranges the app itself uses: `oop`, `ip` [M,1326], unblocked
            self.pairs = (t(z["oop"]), t(z["ip"]))

    def _shape(self, r, value, gen):
        """A plausible later-street version of a range: thinned by strength, sharpened, holes punched."""
        n, L, H = r.shape
        u = lambda *s: torch.rand(*s, generator=gen, device=self.dev)
        lean = (u(n, L, 1) * 2 - 1) * 6.0
        centre = u(n, L, 1)
        band = torch.sigmoid(lean * (value[:, None] - centre))                      # keep strong or weak hands
        polar = 1 - 0.95 * torch.exp(-(((value[:, None] - centre) / 0.18) ** 2))    # drop the middle
        kind = u(n, L, 1)
        m = torch.where(kind < 0.45, band, torch.where(kind < 0.65, polar, torch.ones_like(band)))
        noise = torch.exp(torch.randn(n, L, H, generator=gen, device=self.dev) * u(n, L, 1) * 1.2)
        drop = (u(n, L, H) > u(n, L, 1) * 0.5).float()
        return r * m * noise * drop

    @torch.no_grad()
    def batch(self, boards: int, per: int, gen, strength):
        idx = torch.randint(0, self.n, (boards,), generator=gen, device=self.dev)
        b = self.board[idx]
        oh = torch.zeros(boards, 52, device=self.dev).scatter_(1, b, 1.0)
        unb = 1.0 - torch.clamp(oh[:, self.c0] + oh[:, self.c1], 0, 1)
        pick = torch.randint(0, self.n, (boards, per), generator=gen, device=self.dev)
        pick[:, 0] = idx
        o, i = self.oop[pick].float(), self.ip[pick].float()
        if self.pairs is not None:
            half = per // 2
            q = torch.randint(0, len(self.pairs[0]), (boards, half), generator=gen, device=self.dev)
            o[:, per - half :], i[:, per - half :] = self.pairs[0][q], self.pairs[1][q]
        value = strength(b, oh, unb)
        so, si = self._shape(o, value, gen), self._shape(i, value, gen)
        so[:, 0], si[:, 0] = o[:, 0], i[:, 0]                                        # one spot as it was dealt
        out = []
        for r in (so, si):
            r = r * unb[:, None]
            s = r.sum(2, keepdim=True)
            out.append(torch.where(s > 1e-6, r / s.clamp_min(1e-9), (unb / unb.sum(1, keepdim=True))[:, None]))
        u = torch.rand(boards, per, generator=gen, device=self.dev)
        spr = self.spr[0] * (self.spr[1] / self.spr[0]) ** u
        src = torch.randint(0, self.n, (boards, per), generator=gen, device=self.dev)
        rank_hist = oh.view(boards, 13, 4).sum(2)
        paired = (rank_hist.amax(1) > 1).float()
        suit = oh.view(boards, 13, 4).sum(1).amax(1) / 4.0
        e = lambda v: v[:, None].expand(-1, per)
        # Rake off for two in five rows: the desktop solves without it.
        on = (torch.rand(boards, per, generator=gen, device=self.dev) > 0.4).float()
        scal = torch.stack(
            [torch.log1p(spr), 1 / (1 + spr), torch.log1p(self.pot[src]) / 5, self.rake[src] * on, self.cap[src] * on / 5, e(paired), e(suit)], dim=2
        )
        x = torch.cat([out[0], out[1], oh[:, None].expand(-1, per, -1), scal], dim=2)
        return oh, unb, x, out[0], out[1], self.places[self.kind[idx]].float()


class ExactRows:
    """Solved situations held on the GPU, each with the values the solver found."""

    def __init__(self, paths, device):
        ds = TurnShardDataset(paths, augment_g=True)
        rows = torch.utils.data.DataLoader(ds, batch_size=512, num_workers=min(8, os.cpu_count() or 1))
        cols = [[] for _ in range(7)]
        for row in rows:
            x, o, i, yo, yi, _, known = row
            top = [r.amax(1, keepdim=True).clamp_min(1e-9) for r in (o, i)]
            keep = (x[:, 2 * NUM_COMBOS :], (o / top[0]).half(), (i / top[1]).half(), yo, yi, known.bool(), x[:, 2 * NUM_COMBOS : SCALAR_OFF].topk(4, 1).indices.sort(1).values)
            for c, v in zip(cols, keep):
                c.append(v.to(device))
        self.tail, self.oop, self.ip, self.yo, self.yi, self.known, boards = (torch.cat(c) for c in cols)
        kinds, self.kind = boards.unique(dim=0, return_inverse=True)
        self.places = torch.cat([river_places(k).half() for k in kinds.split(32)])
        self.n, self.dev = len(ds), device

    def batch(self, rows: int, gen):
        k = torch.randint(0, self.n, (rows,), generator=gen, device=self.dev)
        o, i = (r / r.sum(1, keepdim=True).clamp_min(1e-9) for r in (self.oop[k].float(), self.ip[k].float()))
        tail = self.tail[k]
        return tail[:, :52], torch.cat([o, i, tail], 1), o, i, self.yo[k], self.yi[k], self.known[k].float(), self.places[self.kind[k]].float()


def make_strength(teacher, device):
    """A rough 0 to 1 order of hands on a board, read from the teacher at shallow stacks against a flat range."""

    @torch.no_grad()
    def f(board, oh, unb):
        n = len(oh)
        r = unb / unb.sum(1, keepdim=True)
        rank_hist = oh.view(n, 13, 4).sum(2)
        scal = torch.zeros(n, NUM_SCALARS, device=device)
        scal[:, 0], scal[:, 1], scal[:, 2] = math.log1p(0.2), 1 / 1.2, math.log1p(20) / 5
        scal[:, 5], scal[:, 6] = (rank_hist.amax(1) > 1).float(), oh.view(n, 13, 4).sum(1).amax(1) / 4
        with torch.autocast(device.type, dtype=torch.bfloat16, enabled=device.type == "cuda"):
            v, _ = teacher(torch.cat([r, r, oh, scal], 1), r, r, unb)
        v = torch.where(unb > 0, v.float(), torch.full_like(v.float(), -1e3))
        return v.argsort(1).argsort(1).float().sub((unb == 0).sum(1, keepdim=True)).clamp_min(0) / unb.sum(1, keepdim=True)

    return f


@torch.no_grad()
def score_exact(model, ds, device, limit: int = 2000) -> dict:
    """Range-weighted error in % of the pot against exact labels, one suit order per spot."""
    err, n = [], min(limit, len(ds))
    for s in range(0, n, 32):
        rows = [ds[k] for k in range(s, min(n, s + 32))]
        x, o, i, yo, yi, u = (torch.stack([r[k] for r in rows]).to(device) for k in range(6))
        po, pi = model(x, o, i, u)[:2]
        w = lambda r: r / r.sum(1, keepdim=True).clamp_min(1e-8)
        err.append(50 * (((po.float() - yo).abs() * w(o)).sum(1) + ((pi.float() - yi).abs() * w(i)).sum(1)))
    e = torch.cat(err)
    return {"mean": float(e.mean()), "worst10": float(e.sort().values[int(len(e) * 0.9) :].mean())}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--teacher", required=True)
    ap.add_argument("--train", nargs="+", required=True)
    ap.add_argument("--val", nargs="+", required=True)
    ap.add_argument("--val2", nargs="+", default=None, help="A second exact set, scored apart")
    ap.add_argument("--exact", nargs="+", default=None, help="Solved shards whose own values are trained on")
    ap.add_argument("--exact-rows", type=int, default=192, help="Of those, how many in each step")
    ap.add_argument("--init", default=None, help="Start from this split checkpoint; its sizes win")
    ap.add_argument("--app-ranges", default=None, help=".npz with `oop` and `ip` [M,1326]: half of every batch uses them")
    ap.add_argument("--steps", type=int, default=60000)
    ap.add_argument("--minutes", type=float, default=0, help="Fit the schedule into this much time instead of --steps")
    ap.add_argument("--boards", type=int, default=64)
    ap.add_argument("--per-board", type=int, default=12)
    ap.add_argument("--lr", type=float, default=1.5e-3)
    ap.add_argument("--label-fp32", action="store_true", help="Teacher labels in full precision")
    ap.add_argument("--enc-width", type=int, default=256)
    ap.add_argument("--rounds", type=int, default=3)
    ap.add_argument("--keys", type=int, default=256)
    ap.add_argument("--ctx-width", type=int, default=768)
    ap.add_argument("--ctx-blocks", type=int, default=2)
    ap.add_argument("--uniform-weight", type=float, default=0.2)
    ap.add_argument("--eval-every", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    torch.manual_seed(a.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    cuda = device.type == "cuda"
    if cuda:
        torch.set_float32_matmul_precision("high")
    st, w, b, zs, t_meta, info = load_checkpoint(Path(a.teacher))
    ac = info["arch_cfg"]
    teacher = build_model(ac["arch"], w, b, zs, int(ac["ds_width"]), int(ac["ds_rounds"])).to(device).eval()
    teacher.load_state_dict(st)
    teacher.requires_grad_(False)
    expand = lambda pats: sorted(p for q in pats for p in (glob.glob(q) or [q]))
    spots = GpuSpots(expand(a.train), device, a.app_ranges)
    val = TurnShardDataset(expand(a.val), augment_g=False)
    val2 = TurnShardDataset(expand(a.val2), augment_g=False) if a.val2 else None
    solved = ExactRows(expand(a.exact), device) if a.exact else None
    start = torch.load(a.init, map_location=device, weights_only=True) if a.init else None
    model = (TurnSplitNet(**start["split"]) if start else TurnSplitNet(a.enc_width, a.rounds, a.keys, a.ctx_width, a.ctx_blocks)).to(device)
    if start:
        model.load_state_dict(start["state_dict"], strict=False)
        print("starts at", score_exact(model.eval(), val, device), score_exact(model, val2, device) if val2 else "", flush=True)
        model.train()
    ema = {k: v.detach().clone() for k, v in model.state_dict().items()}
    print(f"split net {model.cfg}: {sum(p.numel() for p in model.parameters()):,} params | {spots.n:,} seed spots, SPR {spots.spr}", flush=True)
    print("teacher against exact labels:", score_exact(teacher, val, device), score_exact(teacher, val2, device) if val2 else "", flush=True)
    if solved:
        print(f"{solved.n:,} solved situations on {len(solved.places):,} boards", flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-3, betas=(0.9, 0.98))
    gen = torch.Generator(device=device).manual_seed(a.seed)
    held = torch.Generator(device=device).manual_seed(987)
    strength = make_strength(teacher, device)
    label_t = torch.compile(teacher) if cuda else teacher
    amp = lambda: torch.autocast(device.type, dtype=torch.bfloat16, enabled=cuda)

    def labelled(g, boards, exact=False):
        oh, unb, x, o, i, pl = spots.batch(boards, a.per_board, g, strength)
        ub = unb[:, None].expand(-1, a.per_board, -1).flatten(0, 1)
        with torch.no_grad(), torch.autocast(device.type, dtype=torch.bfloat16, enabled=cuda and not (exact or a.label_fp32)):
            to, ti, tr = (teacher if exact else label_t)(x.flatten(0, 1), o.flatten(0, 1), i.flatten(0, 1), ub, return_rake=True)
        return oh, ub, x, o, i, pl, to.float(), ti.float(), tr.float()

    held_batches = [labelled(held, a.boards, exact=True) for _ in range(4)]
    if cuda:
        gap = []
        with torch.no_grad(), amp():
            for oh, ub, x, o, i, pl, to, ti, tr in held_batches:
                fo, fi = o.flatten(0, 1), i.flatten(0, 1)
                qo, qi = label_t(x.flatten(0, 1), fo, fi, ub)[:2]
                gap.append(50 * (((qo.float() - to).abs() * fo).sum(1) + ((qi.float() - ti).abs() * fi).sum(1)))
        print(f"16-bit labels are {float(torch.cat(gap).mean()):.3f}% of the pot away from 32-bit ones", flush=True)

    def against_teacher() -> tuple[float, str]:
        tot, depth = [], []
        with torch.no_grad():
            for oh, ub, x, o, i, pl, to, ti, tr in held_batches:
                po, pi = model.forward_grouped(oh, x, o, i, pl)[:2]
                fo, fi = o.flatten(0, 1), i.flatten(0, 1)
                tot.append(50 * (((po - to).abs() * fo).sum(1) + ((pi - ti).abs() * fi).sum(1)))
                depth.append(torch.expm1(x[:, :, SCALAR_OFF].flatten(0, 1)))
        t, d = torch.cat(tot), torch.cat(depth)
        bands = ((0, 1), (1, 4), (4, 10), (10, 99))
        return float(t.mean()), " ".join(f"{float(t[(d >= lo) & (d < hi)].mean()):.2f}" for lo, hi in bands)

    t0, step, run, best = time.time(), 0, 0.0, math.inf
    share = 0.0
    while share < 1.0:
        share = (time.time() - t0) / (a.minutes * 60) if a.minutes else step / a.steps
        lr = a.lr * min(1.0, (step + 1) / 1000) * (0.5 * (1 + math.cos(math.pi * min(1.0, share))) * 0.99 + 0.01)
        for g in opt.param_groups:
            g["lr"] = lr
        oh, ub, x, o, i, pl, to, ti, tr = labelled(gen, a.boards)
        with amp():
            po, pi, rk, _ = model.forward_grouped(oh, x, o, i, pl)
        # Errors count relative to what is at stake, softened, so deep stacks do not drown the rest.
        inv = x[:, :, SCALAR_OFF + 1].flatten(0, 1)[:, None].sqrt()
        loss = compute_loss(po, pi, o.flatten(0, 1), i.flatten(0, 1), to, ti, ub, inv_scale=inv, uniform_weight=a.uniform_weight)
        loss = loss + 0.1 * F.huber_loss(rk, tr, delta=0.15)
        if solved:
            soh, sx, so, si, yo, yi, known, spl = solved.batch(a.exact_rows, gen)
            with amp():
                qo, qi = model.forward_grouped(soh, sx[:, None], so[:, None], si[:, None], spl)[:2]
            loss = loss + compute_loss(qo, qi, so, si, yo, yi, known, inv_scale=sx[:, SCALAR_OFF + 1 : SCALAR_OFF + 2].sqrt(), uniform_weight=a.uniform_weight)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        step += 1
        run += float(loss.detach()) if step % 50 == 0 else 0.0
        if step % 10 == 0:
            # Averages over about the last tenth of the run so far, 2000 steps at most: early weights must fade.
            d = 1 - 10 / min(2000.0, max(10.0, step * 0.1))
            for k, v in model.state_dict().items():
                ema[k].lerp_(v.detach(), 1 - d) if v.is_floating_point() else ema[k].copy_(v)
        if step % a.eval_every == 0 or share >= 1.0:
            live = {k: v.detach().clone() for k, v in model.state_dict().items()}
            model.load_state_dict(ema)
            model.eval()
            ev = score_exact(model, val, device)
            ev2 = score_exact(model, val2, device) if val2 else None
            vt, by_depth = against_teacher()
            model.load_state_dict(live)
            vt_live = against_teacher()[0]
            rate = step * a.boards * a.per_board / (time.time() - t0)
            print(
                f"step {step} {share * 100:.0f}% {(time.time() - t0) / 60:.1f}min {rate:.0f} rows/s loss {run / max(1, a.eval_every // 50):.5f} "
                f"| exact labels {ev['mean']:.3f}% (worst tenth {ev['worst10']:.3f}%){' | second set %.3f%% (%.3f%%)' % (ev2['mean'], ev2['worst10']) if ev2 else ''} | against teacher {vt:.3f}% (live weights {vt_live:.3f}%), by stack depth 0/1/4/10+ pots: {by_depth}",
                flush=True,
            )
            run = 0.0
            score = ev["mean"] + (ev2["mean"] if ev2 else 0.0)
            if score < best or share >= 1.0:
                best = min(best, score)
                torch.save({"split": model.cfg, "state_dict": ema, "step": step, "exact": ev, "vs_teacher": vt}, a.out)
            model.train()

    # How unusual a situation looks to this network, measured on its own context vector.
    model.load_state_dict(ema)
    model.eval()
    embs = []
    with torch.no_grad():
        for _ in range(60):
            oh, unb, x, o, i, pl = spots.batch(a.boards, a.per_board, gen, strength)
            embs.append(model.forward_grouped(oh, x, o, i, pl)[3].float().cpu().numpy())
    e = np.concatenate(embs).astype(np.float64)
    fit, check = e[: len(e) * 3 // 4], e[len(e) * 3 // 4 :]
    mean = fit.mean(0)
    cov = np.cov((fit - mean).T)
    cov = 0.999 * cov + 0.001 * np.trace(cov) / len(cov) * np.eye(len(cov))
    prec = np.linalg.inv(cov)
    dist = np.sqrt(np.einsum("nd,de,ne->n", check - mean, prec, check - mean))
    np.savez(os.path.splitext(a.out)[0] + ".ood.npz", mean=mean.astype(np.float32), precision=prec.astype(np.float32))
    meta = {
        **{k: t_meta.get(k) for k in ("abstraction_id", "abstraction", "solver_version", "trained_ranges", "rake_free", "label_iters")},
        "arch": "split", **model.cfg, "distilled_from": os.path.basename(a.teacher), "seed_spots": spots.n, "steps": step,
        "rows": step * a.boards * a.per_board, "exact": ev, "vs_teacher": vt, "ood_threshold": float(np.percentile(dist, 99)),
        "abstraction_name": ABSTRACTION_NAMES.get(t_meta.get("abstraction_id")),
    }
    Path(os.path.splitext(a.out)[0] + ".meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print("DONE", json.dumps({"exact": ev, "vs_teacher": vt, "steps": step}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
