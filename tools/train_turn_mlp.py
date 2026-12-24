#!/usr/bin/env python3
"""
Riverline V1 Turn-Start DeepStack/ReBeL CFV MLP Trainer (PyTorch CUDA, GTX 1660 Super).

Features:
  - Zero-copy np.memmap loader for `RTSD` v1 binary shards (verifies matching abstraction_id)
  - Exact Suit-Stabilizer G canonicalization + random G-augmentation (train) + exact |G|-averaging (val)
  - DeepStack/ReBeL Residual MLP (4.4M params) with outer exact zero-sum pot-conservation layer
  - Trains on ALL 1,128 unblocked combos (including zero-reach combos for node-locking)
  - Fits Ledoit-Wolf shrinkage Mahalanobis OOD detector on the 768-dim penultimate embedding

Usage (on Desktop GTX 1660 Super):
  python tools/train_turn_mlp.py \
    --train data/turn_train_shard0.rtsd \
    --val data/turn_val_400it.rtsd \
    --epochs 30 --batch-size 256 --out models/turn_mlp_v1.pt
"""

from __future__ import annotations

import argparse
import copy
import glob
import itertools
import json
import math
import os
import struct
import sys
import time
from pathlib import Path
from typing import List, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.covariance import LedoitWolf
from torch.utils.data import DataLoader, Dataset

NUM_COMBOS = 1326
HEADER_BYTES = 32
ABSTRACTION_NAMES = {1: "golden_v1", 2: "rich_v1", 3: "golden_v2"}
RECORD_DTYPE = np.dtype(
    [
        ("board", np.uint8, 4),
        ("range_kind", np.uint8),
        ("pad", np.uint8, 3),
        ("pot_bb", "<f4"),
        ("eff_stack_bb", "<f4"),
        ("rake_pct", "<f4"),
        ("rake_cap_bb", "<f4"),
        ("expl_pct_pot", "<f4"),
        ("oop_reach", "<f4", NUM_COMBOS),
        ("ip_reach", "<f4", NUM_COMBOS),
        ("oop_cfv", "<f4", NUM_COMBOS),
        ("ip_cfv", "<f4", NUM_COMBOS),
    ],
    align=False,
)
assert RECORD_DTYPE.itemsize == 21244, f"Unexpected record size: {RECORD_DTYPE.itemsize}"


def build_combo_and_suit_tables() -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Precomputes 1,326 combo card indices and all 24 suit-permutation lookup tables."""
    c0_arr = np.empty(NUM_COMBOS, dtype=np.int64)
    c1_arr = np.empty(NUM_COMBOS, dtype=np.int64)
    pair_to_idx = np.full((52, 52), -1, dtype=np.int64)
    idx = 0
    for a in range(52):
        for b in range(a + 1, 52):
            c0_arr[idx] = a
            c1_arr[idx] = b
            pair_to_idx[a, b] = idx
            pair_to_idx[b, a] = idx
            idx += 1

    perms = list(itertools.permutations(range(4)))  # 24 permutations
    perm_card = np.empty((24, 52), dtype=np.int64)
    perm_combo = np.empty((24, NUM_COMBOS), dtype=np.int64)
    for p_idx, p in enumerate(perms):
        for c in range(52):
            r, s = divmod(c, 4)
            perm_card[p_idx, c] = r * 4 + p[s]
        for ci in range(NUM_COMBOS):
            na = perm_card[p_idx, c0_arr[ci]]
            nb = perm_card[p_idx, c1_arr[ci]]
            perm_combo[p_idx, ci] = pair_to_idx[na, nb]
    return c0_arr, c1_arr, perm_card, perm_combo


C0_ARR, C1_ARR, PERM_CARD, PERM_COMBO = build_combo_and_suit_tables()
ALL_SUIT_PERMS = list(itertools.permutations(range(4)))


def board_canonical_and_stabilizer(board: np.ndarray) -> List[int]:
    """
    Returns the list of permutation indices (subset of 0..23) that map `board`
    to its canonical suit-sorted form. Every returned permutation maps `board`
    to the exact same canonical board; its cardinality is |G| in {1, 2, 6}.
    """
    suit_ranks = [[] for _ in range(4)]
    for c in board:
        r, s = divmod(int(c), 4)
        suit_ranks[s].append(r)
    keys = [(-len(rs), tuple(-x for x in sorted(rs, reverse=True))) for rs in suit_ranks]
    # Canonical ordering assigns new suit 0..3 to old suits sorted by keys ascending
    # A permutation p (old_suit -> new_suit) is canonical iff keys[old] is non-decreasing in p[old].
    valid_p = []
    for p_idx, p in enumerate(ALL_SUIT_PERMS):
        inv = [0] * 4
        for old_s, new_s in enumerate(p):
            inv[new_s] = old_s
        ordered_keys = [keys[inv[ns]] for ns in range(4)]
        if ordered_keys[0] <= ordered_keys[1] <= ordered_keys[2] <= ordered_keys[3]:
            valid_p.append(p_idx)
    return valid_p


def read_rtsd_solver_version(path: str) -> int:
    with open(path, "rb") as f:
        hdr = f.read(HEADER_BYTES)
    if len(hdr) < HEADER_BYTES:
        return 0
    return int(struct.unpack("<I", hdr[24:28])[0])


def open_rtsd_shard(path: str) -> Tuple[np.memmap, int, int]:
    with open(path, "rb") as f:
        hdr = f.read(HEADER_BYTES)
    magic, ver, abs_id, num_spots, iters, rec_bytes = struct.unpack("<4sIIIII", hdr[:24])
    if magic != b"RTSD" or ver != 1 or rec_bytes != RECORD_DTYPE.itemsize:
        raise ValueError(f"Invalid RTSD v1 shard: {path} (magic={magic}, ver={ver}, rec={rec_bytes})")
    mm = np.memmap(path, dtype=RECORD_DTYPE, mode="r", offset=HEADER_BYTES, shape=(num_spots,))
    return mm, abs_id, iters


FLOAT_FIELDS = ("pot_bb", "eff_stack_bb", "rake_pct", "rake_cap_bb", "expl_pct_pot",
                "oop_reach", "ip_reach", "oop_cfv", "ip_cfv")


def record_finite_mask(mm: np.memmap, chunk: int = 2048) -> np.ndarray:
    """True for each record whose numbers are all finite. Reads the shard in chunks."""
    ok = np.ones(len(mm), dtype=bool)
    for s in range(0, len(mm), chunk):
        part = mm[s : s + chunk]
        for f in FLOAT_FIELDS:
            v = part[f]
            ok[s : s + chunk] &= np.isfinite(v).reshape(len(part), -1).all(axis=1)
    return ok


class TurnShardDataset(Dataset):
    def __init__(
        self,
        shard_paths: List[str],
        max_spots: int | None = None,
        augment_g: bool = True,
        spr_min: float | None = None,
        spr_max: float | None = None,
        allow_unlabelled: bool = False,
    ):
        if not shard_paths:
            raise ValueError("No shard paths provided")
        self.shards: List[np.memmap] = []
        self.cum_sizes: List[int] = [0]
        self.abstraction_id: int | None = None
        self.label_iters: int | None = None
        self.solver_version: int | None = None
        self.shard_versions: List[int] = []
        total = 0
        for p in shard_paths:
            if not os.path.exists(p) or os.path.getsize(p) < HEADER_BYTES:
                print(f"[warn] skipping empty/incomplete shard: {p}")
                continue
            mm, abs_id, shard_iters = open_rtsd_shard(p)
            if len(mm) == 0:
                continue
            if int(shard_iters) == 0 and not allow_unlabelled:
                raise ValueError(f"{p} holds seed spots without solved values (datagen --iters 0)")
            sver = read_rtsd_solver_version(p)
            self.shard_versions.append(sver)
            if self.solver_version is None:
                self.solver_version = sver
            elif {self.solver_version, sver} == {2, 3}:
                self.solver_version = 3  # differ only on hands nobody holds; `known` leaves those out
            elif self.solver_version != sver:
                raise ValueError(
                    f"Solver version mismatch: {p} has solver_version={sver}, expected {self.solver_version} "
                    f"(do not mix pre-F5 and post-F5 shards)"
                )
            if self.label_iters is None:
                self.label_iters = int(shard_iters)
            elif self.label_iters != int(shard_iters):
                print(f"[warn] mixed label iteration counts: {self.label_iters} vs {shard_iters} in {p}")
            if self.abstraction_id is None:
                self.abstraction_id = abs_id
            elif self.abstraction_id != abs_id:
                raise ValueError(f"Abstraction mismatch: {p} has {abs_id}, expected {self.abstraction_id}")
            self.shards.append(mm)
            total += len(mm)
            self.cum_sizes.append(total)
        if total == 0:
            raise ValueError("No non-empty valid .rtsd shards found")

        # A record with any non-finite number (one NaN solve in the Dec 2026 burst) would turn the
        # loss into NaN, so it is dropped here and counted.
        finite_masks = [record_finite_mask(mm) for mm in self.shards]
        self.dropped_nonfinite = int(sum(len(m) - int(m.sum()) for m in finite_masks))
        if self.dropped_nonfinite:
            print(f"[warn] dropped {self.dropped_nonfinite} record(s) with NaN or infinite values")

        self.filtered_indices: np.ndarray | None = None
        if spr_min is not None or spr_max is not None or self.dropped_nonfinite:
            keep: List[int] = []
            offset = 0
            for mm, finite in zip(self.shards, finite_masks):
                pot = np.maximum(mm["pot_bb"].astype(np.float32), 1e-6)
                spr = mm["eff_stack_bb"].astype(np.float32) / pot
                mask = finite.copy()
                if spr_min is not None:
                    mask &= spr >= spr_min
                if spr_max is not None:
                    mask &= spr < spr_max
                local_idx = np.nonzero(mask)[0] + offset
                keep.append(local_idx)
                offset += len(mm)
            all_keep = np.concatenate(keep) if keep else np.empty(0, dtype=np.int64)
            if max_spots is not None:
                all_keep = all_keep[:max_spots]
            self.filtered_indices = all_keep
            self.total_spots = int(len(all_keep))
        else:
            self.total_spots = min(total, max_spots) if max_spots is not None else total
        self.augment_g = augment_g

    def __len__(self) -> int:
        return self.total_spots

    def trained_ranges(self) -> dict:
        """Pot (bb) and SPR ranges actually present in the selected spots (for the model manifest)."""
        pots, sprs = [], []
        rake_max = 0.0
        cap_max = 0.0
        for s_idx, mm in enumerate(self.shards):
            start = self.cum_sizes[s_idx]
            end = self.cum_sizes[s_idx + 1]
            if self.filtered_indices is not None:
                sel = self.filtered_indices[(self.filtered_indices >= start) & (self.filtered_indices < end)] - start
                if len(sel) == 0:
                    continue
                pot = mm["pot_bb"][sel].astype(np.float64)
                eff = mm["eff_stack_bb"][sel].astype(np.float64)
                rp = mm["rake_pct"][sel]
                rc = mm["rake_cap_bb"][sel]
            else:
                if start >= self.total_spots:
                    break
                take = min(end, self.total_spots) - start
                if take <= 0:
                    continue
                pot = mm["pot_bb"][:take].astype(np.float64)
                eff = mm["eff_stack_bb"][:take].astype(np.float64)
                rp = mm["rake_pct"][:take]
                rc = mm["rake_cap_bb"][:take]
            spr = eff / np.maximum(pot, 1e-6)
            pots.append((float(pot.min()), float(pot.max())))
            sprs.append((float(spr.min()), float(spr.max())))
            rake_max = max(rake_max, float(rp.max()))
            cap_max = max(cap_max, float(rc.max()))
        if not pots:
            raise ValueError("No spots selected in dataset (check spr_min/spr_max/max_spots filters)")
        return {
            "pot_min": min(a for a, _ in pots), "pot_max": max(b for _, b in pots),
            "spr_min": min(a for a, _ in sprs), "spr_max": max(b for _, b in sprs),
            "rake_pct_max": rake_max, "rake_cap_bb_max": cap_max,
        }

    def _get_rec(self, idx: int):
        real_idx = int(self.filtered_indices[idx]) if self.filtered_indices is not None else idx
        for s_idx, mm in enumerate(self.shards):
            start = self.cum_sizes[s_idx]
            end = self.cum_sizes[s_idx + 1]
            if real_idx < end:
                return mm[real_idx - start]
        raise IndexError(idx)

    def _version_of(self, idx: int) -> int:
        real_idx = int(self.filtered_indices[idx]) if self.filtered_indices is not None else idx
        return self.shard_versions[int(np.searchsorted(self.cum_sizes, real_idx, side="right")) - 1]

    def encode_record(self, rec, p_idx: int):
        perm_c = PERM_CARD[p_idx]
        perm_k = PERM_COMBO[p_idx]

        board = perm_c[rec["board"]]
        board_oh = np.zeros(52, dtype=np.float32)
        board_oh[board] = 1.0

        # Unblocked 1,326-combo mask in permuted space
        blocked_card = np.zeros(52, dtype=bool)
        blocked_card[board] = True
        unblocked = (~(blocked_card[C0_ARR] | blocked_card[C1_ARR])).astype(np.float32)

        # Scatter reaches & CFVs by inverse permutation: new_vec[perm_k[old]] = old_vec[old]
        oop_r = np.zeros(NUM_COMBOS, dtype=np.float32)
        ip_r = np.zeros(NUM_COMBOS, dtype=np.float32)
        oop_y = np.zeros(NUM_COMBOS, dtype=np.float32)
        ip_y = np.zeros(NUM_COMBOS, dtype=np.float32)
        oop_r[perm_k] = rec["oop_reach"]
        ip_r[perm_k] = rec["ip_reach"]
        oop_y[perm_k] = rec["oop_cfv"]
        ip_y[perm_k] = rec["ip_cfv"]

        pot = float(rec["pot_bb"])
        eff = float(rec["eff_stack_bb"])
        spr = eff / max(pot, 1e-6)
        ranks = board // 4
        suits = board % 4
        paired = 1.0 if len(set(ranks.tolist())) < 4 else 0.0
        max_suit = max(np.bincount(suits, minlength=4).tolist()) / 4.0

        scalars = np.array(
            [
                math.log1p(spr),
                1.0 / (1.0 + spr),
                math.log1p(pot) / 5.0,
                float(rec["rake_pct"]),
                float(rec["rake_cap_bb"]) / 5.0,
                paired,
                max_suit,
            ],
            dtype=np.float32,
        )
        x = np.concatenate([oop_r, ip_r, board_oh, scalars], axis=0)
        return x, oop_r, ip_r, oop_y, ip_y, unblocked

    def __getitem__(self, idx: int):
        rec = self._get_rec(idx)
        g_perms = board_canonical_and_stabilizer(rec["board"])
        if self.augment_g and len(g_perms) > 1:
            p_idx = g_perms[np.random.randint(0, len(g_perms))]
        else:
            p_idx = g_perms[0]
        x, oop_r, ip_r, oop_y, ip_y, unblocked = self.encode_record(rec, p_idx)
        # Hands whose values were really solved: version 3 skips the ones neither player holds.
        known = unblocked * ((oop_r > 0) | (ip_r > 0)) if self._version_of(idx) == 3 else unblocked
        return (
            torch.from_numpy(x),
            torch.from_numpy(oop_r),
            torch.from_numpy(ip_r),
            torch.from_numpy(oop_y),
            torch.from_numpy(ip_y),
            torch.from_numpy(unblocked),
            torch.from_numpy(known.astype(np.float32)),
        )


class ResBlock(nn.Module):
    def __init__(self, width: int, dropout: float = 0.0):
        super().__init__()
        self.norm1 = nn.LayerNorm(width)
        self.fc1 = nn.Linear(width, width)
        self.norm2 = nn.LayerNorm(width)
        self.fc2 = nn.Linear(width, width)
        self.drop = nn.Dropout(dropout) if dropout > 0 else nn.Identity()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.silu(self.norm1(x))
        h = self.drop(self.fc1(h))
        h = F.silu(self.norm2(h))
        h = self.fc2(h)
        return x + h


SCALAR_OFF = 2 * NUM_COMBOS + 52  # ln(1+spr), 1/(1+spr), ln(1+pot)/5, rake_pct, rake_cap/5, paired, max_suit


class TurnCfvBase(nn.Module):
    """Shared outer layer: blocker masking + exact zero-sum (pot minus rake) projection.

    zero_sum="valid_opp" (default): labels are per-hand EVs conditioned on the opponent's *valid*
    range (card removal), so the identity weights each hand by `reach_i * valid_opp_mass_i`, and the
    weighted OOP + IP sums equal `1 - expected_rake / pot`. Verified on datagen labels: exactly 1.0
    when rake-free, and exactly 1 - (rake taken) on raked spots. Expected rake is predicted by a
    small head, bounded by the spot's own rake settings (zero when rake is off, so rake-free spots
    keep an exact zero-sum constraint).
    zero_sum="legacy": the original `reach_i` weights and target 1.0 (old checkpoints reproduce).
    """

    def __init__(self, emb_dim: int, zero_sum: str):
        super().__init__()
        if zero_sum not in ("valid_opp", "legacy"):
            raise ValueError(f"unknown zero_sum mode: {zero_sum}")
        self.zero_sum = zero_sum
        inc = torch.zeros(NUM_COMBOS, 52)
        inc[torch.arange(NUM_COMBOS), torch.from_numpy(C0_ARR)] = 1.0
        inc[torch.arange(NUM_COMBOS), torch.from_numpy(C1_ARR)] = 1.0
        # Non-persistent so checkpoints trained before this change still load.
        self.register_buffer("card_inc", inc, persistent=False)
        self.register_buffer("c0_idx", torch.from_numpy(C0_ARR.astype(np.int64)), persistent=False)
        self.register_buffer("c1_idx", torch.from_numpy(C1_ARR.astype(np.int64)), persistent=False)
        if zero_sum == "valid_opp":
            self.rake_head = nn.Linear(emb_dim, 1)
            nn.init.zeros_(self.rake_head.weight)
            nn.init.zeros_(self.rake_head.bias)

    def _valid_opp_mass(self, opp_r: torch.Tensor) -> torch.Tensor:
        """Per hand: opponent reach mass that does not share a card with the hand."""
        total = opp_r.sum(dim=1, keepdim=True)
        per_card = opp_r @ self.card_inc
        return total - per_card[:, self.c0_idx] - per_card[:, self.c1_idx] + opp_r

    @staticmethod
    def rake_bound(scal: torch.Tensor) -> torch.Tensor:
        """Largest possible rake as a fraction of the turn pot, from the input scalars. [B]"""
        sc = scal[:, :5].float()
        # exp(x) - 1 rather than expm1: ONNX opset 17 has no expm1 operator.
        spr = (torch.exp(sc[:, 0]) - 1.0).clamp_min(0.0)
        pot = (torch.exp(5.0 * sc[:, 2]) - 1.0).clamp_min(1e-3)
        pct = sc[:, 3].clamp_min(0.0)
        cap = 5.0 * sc[:, 4]
        bound = pct * (1.0 + 2.0 * spr)
        return torch.where(cap > 0, torch.minimum(bound, cap / pot), bound)

    def rake_target(self, oop_y, ip_y, oop_r, ip_r) -> torch.Tensor:
        """Exact expected rake fraction implied by labels: 1 - (valid-opp weighted EV sums). [B]"""
        w_oop = oop_r.float() * self._valid_opp_mass(ip_r.float())
        w_ip = ip_r.float() * self._valid_opp_mass(oop_r.float())
        s = (oop_y.float() * w_oop).sum(1) / w_oop.sum(1).clamp_min(1e-8) + (ip_y.float() * w_ip).sum(1) / w_ip.sum(1).clamp_min(1e-8)
        return 1.0 - s

    def _project(self, raw_oop, raw_ip, scal, oop_r, ip_r, unblocked, emb):
        raw_oop = raw_oop * unblocked
        raw_ip = raw_ip * unblocked
        with torch.autocast(device_type=scal.device.type, enabled=False):
            raw_oop = raw_oop.float()
            raw_ip = raw_ip.float()
            oop_r32 = oop_r.float()
            ip_r32 = ip_r.float()
            if self.zero_sum == "valid_opp":
                w_oop = oop_r32 * self._valid_opp_mass(ip_r32)
                w_ip = ip_r32 * self._valid_opp_mass(oop_r32)
                rake_hat = torch.sigmoid(self.rake_head(emb.float())).squeeze(1) * self.rake_bound(scal)
            else:
                w_oop, w_ip = oop_r32, ip_r32
                rake_hat = torch.zeros(scal.shape[0], device=scal.device)
            oop_ev = (raw_oop * w_oop).sum(dim=1, keepdim=True) / w_oop.sum(dim=1, keepdim=True).clamp_min(1e-8)
            ip_ev = (raw_ip * w_ip).sum(dim=1, keepdim=True) / w_ip.sum(dim=1, keepdim=True).clamp_min(1e-8)
            drift = (oop_ev + ip_ev - (1.0 - rake_hat).unsqueeze(1)) * 0.5
            pred_oop = (raw_oop - drift) * unblocked
            pred_ip = (raw_ip - drift) * unblocked
        return pred_oop, pred_ip, rake_hat

    @staticmethod
    def _pack(pred_oop, pred_ip, emb, rake_hat, return_embedding, return_rake):
        out = (pred_oop, pred_ip)
        if return_embedding:
            out = out + (emb,)
        if return_rake:
            out = out + (rake_hat,)
        return out


class TurnCfvMlp(TurnCfvBase):
    """Flat residual MLP over the whole 2711-dim input (the original architecture)."""

    def __init__(self, in_dim: int = 2711, width: int = 768, blocks: int = 4, zero_sum: str = "valid_opp"):
        super().__init__(width, zero_sum)
        self.in_proj = nn.Linear(in_dim, width)
        self.blocks = nn.ModuleList([ResBlock(width) for _ in range(blocks)])
        self.final_norm = nn.LayerNorm(width)
        self.out_head = nn.Linear(width, NUM_COMBOS * 2)

    def forward(self, x, oop_r, ip_r, unblocked, return_embedding: bool = False, return_rake: bool = False):
        h = self.in_proj(x)
        for blk in self.blocks:
            h = blk(h)
        emb = F.silu(self.final_norm(h))
        raw = self.out_head(emb)
        po, pi, rk = self._project(raw[:, :NUM_COMBOS], raw[:, NUM_COMBOS:], x[:, SCALAR_OFF:], oop_r, ip_r, unblocked, emb)
        return self._pack(po, pi, emb, rk, return_embedding, return_rake)


class TurnCfvDeepSets(TurnCfvBase):
    """Card-aware, permutation-equivariant model: one small network shared by all 1,326 combos.

    Each combo gets hand features computed in-graph from its two cards and the board (hole ranks,
    pair/suited, rank and suit matches with the board, rank occupancy for straights, its reaches).
    A shared per-combo MLP embeds them; reach-weighted pooling builds each player's range summary;
    `rounds` of pooling let every combo see both ranges; a shared head emits both players' values.
    Sharing weights across combos is the point: the flat MLP learns 2,652 separate output rows.
    Input and output are identical to TurnCfvMlp, so the runtime contract does not change.
    """

    def __init__(self, width: int = 128, rounds: int = 2, zero_sum: str = "valid_opp"):
        super().__init__(width, zero_sum)
        ranks = torch.arange(52) // 4
        suits = torch.arange(52) % 4
        self.register_buffer("rank_of", F.one_hot(ranks, 13).float(), persistent=False)  # [52,13]
        self.register_buffer("suit_of", F.one_hot(suits, 4).float(), persistent=False)   # [52,4]
        c0 = torch.from_numpy(C0_ARR.astype(np.int64))
        c1 = torch.from_numpy(C1_ARR.astype(np.int64))
        r0, r1, s0, s1 = ranks[c0], ranks[c1], suits[c0], suits[c1]
        self.register_buffer("r0", r0, persistent=False)
        self.register_buffer("r1", r1, persistent=False)
        self.register_buffer("s0", s0, persistent=False)
        self.register_buffer("s1", s1, persistent=False)
        hole = torch.cat([F.one_hot(r0, 13), F.one_hot(r1, 13), (r0 == r1).float()[:, None], (s0 == s1).float()[:, None]], dim=1).float()
        self.register_buffer("hole_static", hole, persistent=False)  # [1326, 28]
        self.register_buffer("hole_ranks", (F.one_hot(r0, 13) + F.one_hot(r1, 13)).float(), persistent=False)  # [1326,13]
        feat_dim = 28 + 4 + 13 + 2 + 7  # static, board matches, occupancy, reaches, scalars
        self.phi = nn.Sequential(nn.Linear(feat_dim, width), nn.SiLU(), nn.Linear(width, width), nn.SiLU(), nn.Linear(width, width))
        self.board_mlp = nn.Sequential(nn.Linear(13 + 4 + 7, width), nn.SiLU(), nn.Linear(width, width))
        self.ctx_mlps = nn.ModuleList(
            [nn.Sequential(nn.Linear(3 * width, width), nn.SiLU(), nn.Linear(width, width)) for _ in range(rounds)]
        )
        self.upd_mlps = nn.ModuleList(
            [nn.Sequential(nn.Linear(2 * width + 2, width), nn.SiLU(), nn.Linear(width, width)) for _ in range(rounds)]
        )
        self.norms = nn.ModuleList([nn.LayerNorm(width) for _ in range(rounds)])
        self.head = nn.Sequential(nn.Linear(2 * width, width), nn.SiLU(), nn.Linear(width, 2))

    @staticmethod
    def _cat_linear(lin: nn.Linear, e: torch.Tensor, ctx: torch.Tensor, extra: torch.Tensor | None = None) -> torch.Tensor:
        """`lin(cat([e, ctx broadcast over combos, extra]))` without building the broadcast copy.

        Uses column slices of the same weight matrix, so checkpoints and exports are unchanged;
        the shared `ctx` term is computed once per row instead of once per combo.
        """
        w = lin.weight
        we, wc = e.shape[-1], ctx.shape[-1]
        out = F.linear(e, w[:, :we])
        if extra is not None:
            out = out + F.linear(extra, w[:, we + wc :])
        return out + F.linear(ctx, w[:, we : we + wc], lin.bias)[:, None, :]

    def forward(self, x, oop_r, ip_r, unblocked, return_embedding: bool = False, return_rake: bool = False):
        B = x.shape[0]
        board = x[:, 2 * NUM_COMBOS : 2 * NUM_COMBOS + 52]
        scal = x[:, SCALAR_OFF : SCALAR_OFF + 7]
        rank_hist = board @ self.rank_of  # [B,13]
        suit_hist = board @ self.suit_of  # [B,4]
        matches = torch.stack(
            [rank_hist[:, self.r0], rank_hist[:, self.r1], suit_hist[:, self.s0], suit_hist[:, self.s1]], dim=2
        )  # [B,1326,4]
        occupancy = torch.clamp(rank_hist[:, None, :] + self.hole_ranks[None], 0.0, 1.0)  # [B,1326,13]
        n_live = unblocked.sum(dim=1, keepdim=True).clamp_min(1.0)
        reaches = torch.stack([oop_r * n_live, ip_r * n_live], dim=2)  # ~1 per live combo
        feats = torch.cat(
            [self.hole_static[None].expand(B, -1, -1), matches, occupancy, reaches, scal[:, None, :].expand(-1, NUM_COMBOS, -1)],
            dim=2,
        )
        e = self.phi(feats) * unblocked[:, :, None]  # [B,1326,W]
        g = self.board_mlp(torch.cat([rank_hist, suit_hist, scal], dim=1))  # [B,W]
        w_o = oop_r / oop_r.sum(1, keepdim=True).clamp_min(1e-8)
        w_i = ip_r / ip_r.sum(1, keepdim=True).clamp_min(1e-8)
        ctx = g
        for ctx_mlp, upd_mlp, norm in zip(self.ctx_mlps, self.upd_mlps, self.norms):
            pool_o = torch.einsum("bn,bnw->bw", w_o, e)
            pool_i = torch.einsum("bn,bnw->bw", w_i, e)
            ctx = ctx + ctx_mlp(torch.cat([pool_o, pool_i, ctx], dim=1))
            upd = upd_mlp[2](upd_mlp[1](self._cat_linear(upd_mlp[0], e, ctx, reaches)))
            e = norm(e + upd) * unblocked[:, :, None]
        raw = self.head[2](self.head[1](self._cat_linear(self.head[0], e, ctx)))  # [B,1326,2]
        po, pi, rk = self._project(raw[..., 0], raw[..., 1], x[:, SCALAR_OFF:], oop_r, ip_r, unblocked, ctx)
        return self._pack(po, pi, ctx, rk, return_embedding, return_rake)


def build_model(arch: str = "flat", width: int = 768, blocks: int = 4, zero_sum: str = "valid_opp",
                ds_width: int = 128, ds_rounds: int = 2) -> TurnCfvBase:
    if arch == "flat":
        return TurnCfvMlp(in_dim=2711, width=width, blocks=blocks, zero_sum=zero_sum)
    if arch == "deepsets":
        return TurnCfvDeepSets(width=ds_width, rounds=ds_rounds, zero_sum=zero_sum)
    raise ValueError(f"unknown arch: {arch}")


def compute_loss(
    pred_oop: torch.Tensor,
    pred_ip: torch.Tensor,
    oop_r: torch.Tensor,
    ip_r: torch.Tensor,
    oop_y: torch.Tensor,
    ip_y: torch.Tensor,
    unblocked: torch.Tensor,
    inv_scale: torch.Tensor | None = None,
    uniform_weight: float = 0.35,
) -> torch.Tensor:
    # Masked Huber loss on ALL 1,128 unblocked combos + range-weighted focus.
    # When `inv_scale` is provided (e.g. `1/(1+spr)` for `pot_plus_stack` normalization),
    # labels are rescaled to [-1, 1] so deep SPR spots do not dominate short/mid SPR spots.
    if inv_scale is not None:
        pred_oop = pred_oop * inv_scale
        pred_ip = pred_ip * inv_scale
        oop_y = oop_y * inv_scale
        ip_y = ip_y * inv_scale
    err_oop = F.huber_loss(pred_oop, oop_y, reduction="none", delta=0.15)
    err_ip = F.huber_loss(pred_ip, ip_y, reduction="none", delta=0.15)

    w_oop = oop_r / oop_r.sum(dim=1, keepdim=True).clamp_min(1e-8)
    w_ip = ip_r / ip_r.sum(dim=1, keepdim=True).clamp_min(1e-8)
    weighted_loss = ((err_oop * w_oop).sum(dim=1) + (err_ip * w_ip).sum(dim=1)).mean()

    unb_denom = unblocked.sum(dim=1, keepdim=True).clamp_min(1.0)
    uniform_loss = (((err_oop + err_ip) * unblocked) / unb_denom).sum(dim=1).mean()
    # `uniform_weight` is the share of the loss spent on every unblocked combo equally (the rest is
    # range-weighted). 0.35 reproduces the trained models; lower values focus on combos in range.
    return (1.0 - uniform_weight) * weighted_loss + uniform_weight * uniform_loss


def loss_inv_scale(x: torch.Tensor, loss_norm: str, loss_scale: str) -> torch.Tensor | None:
    """Per-row loss scale for `pot_plus_stack`: `1/(1+SPR)` (`linear`) or its square root (`sqrt`,
    which keeps more gradient on deep spots)."""
    if loss_norm != "pot_plus_stack":
        return None
    inv = x[:, 2 * NUM_COMBOS + 52 + 1 : 2 * NUM_COMBOS + 52 + 2]
    return inv.sqrt() if loss_scale == "sqrt" else inv


def rake_loss_term(rake_hat: torch.Tensor, rake_true: torch.Tensor, kind: str) -> torch.Tensor:
    """`l1` reproduces the trained models; `huber` matches the scale of the CFV loss."""
    if kind == "huber":
        return F.huber_loss(rake_hat, rake_true, delta=0.15)
    return (rake_hat - rake_true).abs().mean()


@torch.no_grad()
def evaluate_with_g_averaging(model: TurnCfvMlp, val_ds: TurnShardDataset, device: torch.device):
    """Evaluates on held-out 400-iter all-river set with exact |G|-stabilizer averaging."""
    model.eval()
    range_abs_errs = []
    combo_abs_errs = []
    spot_weighted_maes = []
    spr_buckets: Dict[str, List[float]] = {"spr<2": [], "2<=spr<6": [], "6<=spr<10": [], "spr>=10": []}
    y_true_all = []
    y_pred_all = []
    embeddings = []

    # Every (record, stabilizer permutation) row is run in batches of `batch_rows`, then averaged
    # back per record in the original suit space: orig[old] = pred[perm_k[old]].
    batch_rows = 256
    n_rec = len(val_ds)
    recs = [val_ds._get_rec(i) for i in range(n_rec)]
    rows = [(i, p) for i in range(n_rec) for p in board_canonical_and_stabilizer(recs[i]["board"])]
    acc_oop_all = np.zeros((n_rec, NUM_COMBOS), dtype=np.float64)
    acc_ip_all = np.zeros((n_rec, NUM_COMBOS), dtype=np.float64)
    emb_all = None
    n_perm = np.zeros(n_rec, dtype=np.int64)
    for start in range(0, len(rows), batch_rows):
        chunk = rows[start : start + batch_rows]
        enc = [val_ds.encode_record(recs[i], p) for i, p in chunk]
        tx = torch.from_numpy(np.stack([e[0] for e in enc])).to(device)
        toop = torch.from_numpy(np.stack([e[1] for e in enc])).to(device)
        tip = torch.from_numpy(np.stack([e[2] for e in enc])).to(device)
        tunb = torch.from_numpy(np.stack([e[5] for e in enc])).to(device)
        po, pi, emb = model(tx, toop, tip, tunb, return_embedding=True)
        po_np = po.float().cpu().numpy()
        pi_np = pi.float().cpu().numpy()
        emb_np = emb.float().cpu().numpy()
        if emb_all is None:
            emb_all = np.zeros((n_rec, emb_np.shape[1]), dtype=np.float64)
        for k, (i, p) in enumerate(chunk):
            perm_k = PERM_COMBO[p]
            acc_oop_all[i] += po_np[k][perm_k]
            acc_ip_all[i] += pi_np[k][perm_k]
            emb_all[i] += emb_np[k]
            n_perm[i] += 1

    for idx in range(n_rec):
        rec = recs[idx]
        inv_g = 1.0 / n_perm[idx]
        pred_oop = acc_oop_all[idx] * inv_g
        pred_ip = acc_ip_all[idx] * inv_g
        embeddings.append(emb_all[idx] * inv_g)

        true_oop = rec["oop_cfv"].astype(np.float64)
        true_ip = rec["ip_cfv"].astype(np.float64)
        ro = rec["oop_reach"].astype(np.float64)
        ri = rec["ip_reach"].astype(np.float64)
        blocked_card = np.zeros(52, dtype=bool)
        blocked_card[rec["board"]] = True
        unb = ~(blocked_card[C0_ARR] | blocked_card[C1_ARR])

        err_o = np.abs(pred_oop - true_oop)
        err_i = np.abs(pred_ip - true_ip)
        w_mae = 0.5 * (
            np.sum(err_o * ro) / max(np.sum(ro), 1e-8) + np.sum(err_i * ri) / max(np.sum(ri), 1e-8)
        )
        spot_weighted_maes.append(w_mae * 100.0)
        range_abs_errs.append(w_mae * 100.0)
        combo_abs_errs.append(0.5 * (np.mean(err_o[unb]) + np.mean(err_i[unb])) * 100.0)
        spr_val = float(rec["eff_stack_bb"]) / max(float(rec["pot_bb"]), 1e-6)
        bkey = "spr<2" if spr_val < 2.0 else ("2<=spr<6" if spr_val < 6.0 else ("6<=spr<10" if spr_val < 10.0 else "spr>=10"))
        spr_buckets[bkey].append(w_mae * 100.0)

        # Range-level EV R^2
        y_true_all.append(np.sum(true_oop * ro) / max(np.sum(ro), 1e-8))
        y_pred_all.append(np.sum(pred_oop * ro) / max(np.sum(ro), 1e-8))

    yt = np.array(y_true_all)
    yp = np.array(y_pred_all)
    ss_res = np.sum((yt - yp) ** 2)
    ss_tot = np.sum((yt - np.mean(yt)) ** 2) + 1e-12
    r2 = float(1.0 - ss_res / ss_tot)
    spot_maes = np.array(spot_weighted_maes)
    worst_decile = float(np.mean(np.sort(spot_maes)[int(len(spot_maes) * 0.9) :]))

    return {
        "val_range_weighted_mae_pct_pot": float(np.mean(range_abs_errs)),
        "val_all_combo_mae_pct_pot": float(np.mean(combo_abs_errs)),
        "val_worst_decile_mae_pct_pot": worst_decile,
        "val_range_ev_r2": r2,
        "val_wmae_by_spr": {k: float(np.mean(v)) for k, v in spr_buckets.items() if v},
        "embeddings": np.stack(embeddings, axis=0),
    }


def fit_ood_detector(model, loader, val_ds, device, out_path: str, max_samples: int = 20000):
    """Fits the Ledoit-Wolf Mahalanobis OOD detector on the model's own penultimate embedding and
    saves `<out>.ood.npz` (mean, precision). Calibrates validation Mahalanobis distances on
    single-frame (`g_perms[0]`) validation embeddings to match runtime inference.
    Returns (fitted detector, val distances, npz path)."""
    embs = []
    with torch.no_grad():
        for x, oop_r, ip_r, _, _, unb, _ in loader:
            _, _, emb = model(x.to(device), oop_r.to(device), ip_r.to(device), unb.to(device), return_embedding=True)
            embs.append(emb.float().cpu().numpy())
            if sum(a.shape[0] for a in embs) >= max_samples:
                break
    lw = LedoitWolf().fit(np.concatenate(embs, axis=0)[:max_samples])

    # Single-frame (g_perms[0]) validation embeddings matching runtime ONNX inference
    val_embs = []
    batch_x, batch_oop, batch_ip, batch_unb = [], [], [], []
    val_bs = 256
    with torch.no_grad():
        for idx in range(len(val_ds)):
            rec = val_ds._get_rec(idx)
            p_idx = board_canonical_and_stabilizer(rec["board"])[0]
            x, oop_r, ip_r, _, _, unblocked = val_ds.encode_record(rec, p_idx)
            batch_x.append(x)
            batch_oop.append(oop_r)
            batch_ip.append(ip_r)
            batch_unb.append(unblocked)
            if len(batch_x) == val_bs or idx == len(val_ds) - 1:
                tx = torch.from_numpy(np.stack(batch_x, axis=0)).to(device)
                toop = torch.from_numpy(np.stack(batch_oop, axis=0)).to(device)
                tip = torch.from_numpy(np.stack(batch_ip, axis=0)).to(device)
                tunb = torch.from_numpy(np.stack(batch_unb, axis=0)).to(device)
                _, _, emb = model(tx, toop, tip, tunb, return_embedding=True)
                val_embs.append(emb.float().cpu().numpy())
                batch_x.clear()
                batch_oop.clear()
                batch_ip.clear()
                batch_unb.clear()
    val_mahal = np.sqrt(np.maximum(0.0, lw.mahalanobis(np.concatenate(val_embs, axis=0))))
    # Persist the detector. Without these arrays the OOD check cannot run anywhere after training.
    ood_path = os.path.splitext(out_path)[0] + ".ood.npz"
    np.savez(ood_path, mean=lw.location_.astype(np.float32), precision=lw.precision_.astype(np.float32))
    return lw, val_mahal, ood_path


def selftest_factored_layers() -> None:
    """The factored first layers must equal `lin(cat([e, ctx, extra]))` (float rounding only)."""
    torch.manual_seed(0)
    B, W = 3, 32
    lin = nn.Linear(2 * W + 2, W)
    e = torch.randn(B, NUM_COMBOS, W)
    ctx = torch.randn(B, W)
    extra = torch.randn(B, NUM_COMBOS, 2)
    ref = lin(torch.cat([e, ctx[:, None, :].expand(-1, NUM_COMBOS, -1), extra], dim=2))
    got = TurnCfvDeepSets._cat_linear(lin, e, ctx, extra)
    head = nn.Linear(2 * W, W)
    ref2 = head(torch.cat([e, ctx[:, None, :].expand(-1, NUM_COMBOS, -1)], dim=2))
    got2 = TurnCfvDeepSets._cat_linear(head, e, ctx)
    d = max(float((ref - got).abs().max()), float((ref2 - got2).abs().max()))
    print(f"selftest: max |factored - concatenated| = {d:.2e}")
    assert d < 1e-4, d
    print("selftest: ok")


def main():
    parser = argparse.ArgumentParser(description="Train Riverline Turn CFV MLP on GTX 1660 Super")
    parser.add_argument("--train", nargs="+", required=True, help="Training .rtsd shard path(s) or globs")
    parser.add_argument("--val", nargs="+", required=True, help="Held-out 400-iter all-river .rtsd shard(s)")
    parser.add_argument("--max-train-spots", type=int, default=None, help="Cap train spots (for 100k/250k/500k curve)")
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--lr", type=float, default=1.5e-3)
    parser.add_argument("--width", type=int, default=768)
    parser.add_argument("--blocks", type=int, default=4)
    parser.add_argument("--bf16", action="store_true", help="Use BF16 mixed precision (recommended on L4/A100)")
    parser.add_argument("--ema-decay", type=float, default=0.0, help="EMA weight decay (e.g. 0.999; 0 disables)")
    parser.add_argument("--grad-clip", type=float, default=1.0, help="Max gradient norm (0 disables)")
    parser.add_argument("--num-workers", type=int, default=0, help="DataLoader workers (use 4 on Linux/Colab)")
    parser.add_argument("--spr-min", type=float, default=None, help="Optional inclusive min SPR filter for specialist split")
    parser.add_argument("--spr-max", type=float, default=None, help="Optional exclusive max SPR filter for specialist split")
    parser.add_argument(
        "--zero-sum",
        choices=["valid_opp", "legacy"],
        default="valid_opp",
        help="Outer zero-sum projection weights (valid_opp is exact for card-removal labels)",
    )
    parser.add_argument("--arch", choices=["flat", "deepsets"], default="flat",
                        help="flat = residual MLP over the whole input; deepsets = card-aware shared per-combo network")
    parser.add_argument("--ds-width", type=int, default=128, help="DeepSets per-combo width")
    parser.add_argument("--ds-rounds", type=int, default=2, help="DeepSets pooling rounds")
    parser.add_argument("--rake-loss", type=float, default=1.0, help="Weight of the expected-rake head loss")
    parser.add_argument("--rake-loss-kind", choices=("l1", "huber"), default="l1",
                        help="l1 reproduces trained models; huber (with --rake-loss 0.1) matches the CFV loss scale")
    parser.add_argument("--loss-scale", choices=("linear", "sqrt"), default="linear",
                        help="pot_plus_stack scale: 1/(1+SPR) (linear) or 1/sqrt(1+SPR) (keeps gradient on deep spots)")
    parser.add_argument("--uniform-weight", type=float, default=0.35,
                        help="Share of the loss on all unblocked combos equally (0.35 = trained models)")
    parser.add_argument("--selftest", action="store_true",
                        help="Check the factored DeepSets layers against the concatenated form, then exit")
    parser.add_argument(
        "--loss-norm",
        choices=("pot", "pot_plus_stack"),
        default="pot",
        help="Loss normalization: `pot` (legacy v1) or `pot_plus_stack` (scales by 1/(1+SPR) for deep v2 spots)",
    )
    parser.add_argument("--init", type=str, default=None, help="Start from this checkpoint of the same shape instead of from nothing")
    parser.add_argument("--out", type=str, default="models/turn_mlp_v1.pt")
    if "--selftest" in sys.argv[1:]:
        # Runs without --train/--val so it can be checked before any data is in place.
        selftest_factored_layers()
        return
    args = parser.parse_args()

    train_paths = sorted(p for pat in args.train for p in (glob.glob(pat) or [pat]))
    val_paths = sorted(p for pat in args.val for p in (glob.glob(pat) or [pat]))
    train_ds = TurnShardDataset(
        train_paths,
        max_spots=args.max_train_spots,
        augment_g=True,
        spr_min=args.spr_min,
        spr_max=args.spr_max,
    )
    val_ds = TurnShardDataset(
        val_paths,
        max_spots=None,
        augment_g=False,
        spr_min=args.spr_min,
        spr_max=args.spr_max,
    )
    if train_ds.abstraction_id != val_ds.abstraction_id:
        raise ValueError(
            f"Train abstraction ({train_ds.abstraction_id}) != Val abstraction ({val_ds.abstraction_id})"
        )
    # Version 3 (active-union labels) differs from 2 only on combos neither player holds, so a
    # v2 validation set may score a v3-trained model; any other mismatch mixes label meanings.
    if train_ds.solver_version != val_ds.solver_version and {train_ds.solver_version, val_ds.solver_version} != {2, 3}:
        raise ValueError(
            f"Train solver_version ({train_ds.solver_version}) != Val solver_version ({val_ds.solver_version}) "
            f"(refusing to mix pre-F5 and post-F5 shards)"
        )

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_bf16 = bool(args.bf16 and device.type == "cuda" and torch.cuda.is_bf16_supported())
    amp_dtype = torch.bfloat16 if use_bf16 else torch.float16
    model = build_model(args.arch, args.width, args.blocks, args.zero_sum, args.ds_width, args.ds_rounds).to(device)
    if args.init:
        model.load_state_dict(torch.load(args.init, map_location=device, weights_only=True)["state_dict"])
    ema_model = copy.deepcopy(model).eval() if args.ema_decay > 0.0 else None
    n_params = sum(p.numel() for p in model.parameters())
    print(
        f"Training {args.arch} turn model ({n_params:,} params) on {device} | dtype={'bf16' if use_bf16 else 'fp16/fp32'} "
        f"| ema={args.ema_decay} | train={len(train_ds):,} val={len(val_ds):,} abs_id={train_ds.abstraction_id}"
    )

    loader = DataLoader(
        train_ds,
        batch_size=args.batch_size,
        shuffle=True,
        num_workers=args.num_workers,
        pin_memory=(device.type == "cuda"),
        persistent_workers=(args.num_workers > 0),
    )
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda" and not use_bf16))

    best_val = float("inf")
    best_metrics = None
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)

    for epoch in range(1, args.epochs + 1):
        t0 = time.time()
        model.train()
        loss_sum = 0.0
        batches = 0
        for x, oop_r, ip_r, oop_y, ip_y, unb, known in loader:
            x = x.to(device, non_blocking=True)
            oop_r = oop_r.to(device, non_blocking=True)
            ip_r = ip_r.to(device, non_blocking=True)
            oop_y = oop_y.to(device, non_blocking=True)
            ip_y = ip_y.to(device, non_blocking=True)
            unb = unb.to(device, non_blocking=True)
            known = known.to(device, non_blocking=True)

            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=(device.type == "cuda"), dtype=amp_dtype):
                po, pi, rake_hat = model(x, oop_r, ip_r, unb, return_rake=True)
                inv_scale = loss_inv_scale(x, args.loss_norm, args.loss_scale)
                loss = compute_loss(po, pi, oop_r, ip_r, oop_y, ip_y, known, inv_scale=inv_scale, uniform_weight=args.uniform_weight)
                if args.zero_sum == "valid_opp" and args.rake_loss > 0:
                    rake_true = model.rake_target(oop_y, ip_y, oop_r, ip_r)
                    loss = loss + args.rake_loss * rake_loss_term(rake_hat, rake_true, args.rake_loss_kind)
            scaler.scale(loss).backward()
            if args.grad_clip > 0.0:
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(model.parameters(), args.grad_clip)
            scaler.step(opt)
            scaler.update()
            if ema_model is not None:
                with torch.no_grad():
                    d = args.ema_decay
                    for ep, mp in zip(ema_model.parameters(), model.parameters()):
                        ep.mul_(d).add_(mp, alpha=1.0 - d)
            loss_sum += float(loss.item())
            batches += 1
        sched.step()

        train_loss = loss_sum / max(batches, 1)
        eval_net = ema_model if ema_model is not None else model
        if epoch % 5 == 0 or epoch == args.epochs or epoch == 1:
            ev = evaluate_with_g_averaging(eval_net, val_ds, device)
            val_mae = ev["val_range_weighted_mae_pct_pot"]
            print(
                f"Epoch {epoch:02d}/{args.epochs} ({time.time()-t0:.1f}s) | train_loss={train_loss:.5f} | "
                f"val_wMAE={val_mae:.3f}% pot | all_combo_MAE={ev['val_all_combo_mae_pct_pot']:.3f}% | "
                f"worst10%={ev['val_worst_decile_mae_pct_pot']:.3f}% | R2={ev['val_range_ev_r2']:.4f}"
            )
            if val_mae < best_val:
                best_val = val_mae
                best_metrics = {k: v for k, v in ev.items() if k != "embeddings"}
                torch.save(
                    {
                        "state_dict": eval_net.state_dict(),
                        "width": args.width,
                        "blocks": args.blocks,
                        "abstraction_id": train_ds.abstraction_id,
                        "solver_version": train_ds.solver_version,
                        "loss_norm": args.loss_norm,
                        "zero_sum": args.zero_sum,
                        "arch": args.arch,
                        "ds_width": args.ds_width,
                        "ds_rounds": args.ds_rounds,
                        "train_spots": len(train_ds),
                        "spr_min": args.spr_min,
                        "spr_max": args.spr_max,
                        "metrics": best_metrics,
                    },
                    args.out,
                )
        else:
            print(f"Epoch {epoch:02d}/{args.epochs} ({time.time()-t0:.1f}s) | train_loss={train_loss:.5f}")

    # Fit Ledoit-Wolf shrinkage Mahalanobis OOD detector on penultimate-layer embeddings (up to 20k train samples)
    print("Fitting Ledoit-Wolf penultimate-layer Mahalanobis OOD detector...")
    model.load_state_dict(torch.load(args.out, map_location=device, weights_only=True)["state_dict"])
    model.eval()
    lw, val_mahal, ood_path = fit_ood_detector(model, loader, val_ds, device, args.out)
    ood_threshold = float(np.percentile(val_mahal, 99))

    meta_out = os.path.splitext(args.out)[0] + ".meta.json"
    ranges = train_ds.trained_ranges()
    summary = {
        "abstraction_id": train_ds.abstraction_id,
        "abstraction": ABSTRACTION_NAMES.get(train_ds.abstraction_id, f"abstraction_{train_ds.abstraction_id}"),
        "solver_version": train_ds.solver_version,
        "loss_norm": args.loss_norm,
        "zero_sum": args.zero_sum,
        "arch": args.arch,
        "ds_width": args.ds_width,
        "ds_rounds": args.ds_rounds,
        "rake_free": ranges["rake_pct_max"] == 0.0 and ranges["rake_cap_bb_max"] == 0.0,
        "width": args.width,
        "blocks": args.blocks,
        "train_spots": len(train_ds),
        "val_spots": len(val_ds),
        "label_iters": train_ds.label_iters,
        "trained_ranges": ranges,
        "params": n_params,
        "best_metrics": best_metrics,
        "ood_stats_file": os.path.basename(ood_path),
        "ood_threshold": ood_threshold,
        "ood_penultimate_ledoit_wolf": {
            "shrinkage": float(lw.shrinkage_),
            "val_p50": float(np.percentile(val_mahal, 50)),
            "val_p95": float(np.percentile(val_mahal, 95)),
            "val_p99": ood_threshold,
        },
    }
    with open(meta_out, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"Saved best model -> {args.out} and metadata -> {meta_out}")


if __name__ == "__main__":
    main()
