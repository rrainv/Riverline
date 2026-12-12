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


def open_rtsd_shard(path: str) -> Tuple[np.memmap, int, int]:
    with open(path, "rb") as f:
        hdr = f.read(HEADER_BYTES)
    magic, ver, abs_id, num_spots, iters, rec_bytes = struct.unpack("<4sIIIII", hdr[:24])
    if magic != b"RTSD" or ver != 1 or rec_bytes != RECORD_DTYPE.itemsize:
        raise ValueError(f"Invalid RTSD v1 shard: {path} (magic={magic}, ver={ver}, rec={rec_bytes})")
    mm = np.memmap(path, dtype=RECORD_DTYPE, mode="r", offset=HEADER_BYTES, shape=(num_spots,))
    return mm, abs_id, iters


class TurnShardDataset(Dataset):
    def __init__(
        self,
        shard_paths: List[str],
        max_spots: int | None = None,
        augment_g: bool = True,
        spr_min: float | None = None,
        spr_max: float | None = None,
    ):
        if not shard_paths:
            raise ValueError("No shard paths provided")
        self.shards: List[np.memmap] = []
        self.cum_sizes: List[int] = [0]
        self.abstraction_id: int | None = None
        self.label_iters: int | None = None
        total = 0
        for p in shard_paths:
            if not os.path.exists(p) or os.path.getsize(p) < HEADER_BYTES:
                print(f"[warn] skipping empty/incomplete shard: {p}")
                continue
            mm, abs_id, shard_iters = open_rtsd_shard(p)
            if len(mm) == 0:
                continue
            # The zero-sum projection and the oracle are rake-free. Fail closed on raked shards
            # (sampled: first, last and every 997th record).
            probe = np.unique(np.concatenate([[0, len(mm) - 1], np.arange(0, len(mm), 997)]))
            if np.any(mm["rake_pct"][probe] > 0) or np.any(mm["rake_cap_bb"][probe] > 0):
                raise ValueError(f"Shard {p} contains raked spots; this model is trained rake-free (rake = 0).")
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

        self.filtered_indices: np.ndarray | None = None
        if spr_min is not None or spr_max is not None:
            keep: List[int] = []
            offset = 0
            for mm in self.shards:
                pot = np.maximum(mm["pot_bb"].astype(np.float32), 1e-6)
                spr = mm["stack_bb"].astype(np.float32) / pot
                mask = np.ones(len(mm), dtype=bool)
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
        for mm in self.shards:
            pot = mm["pot_bb"].astype(np.float64)
            spr = mm["eff_stack_bb"].astype(np.float64) / np.maximum(pot, 1e-6)
            pots.append((float(pot.min()), float(pot.max())))
            sprs.append((float(spr.min()), float(spr.max())))
        return {
            "pot_min": min(a for a, _ in pots), "pot_max": max(b for _, b in pots),
            "spr_min": min(a for a, _ in sprs), "spr_max": max(b for _, b in sprs),
        }

    def _get_rec(self, idx: int):
        real_idx = int(self.filtered_indices[idx]) if self.filtered_indices is not None else idx
        for s_idx, mm in enumerate(self.shards):
            start = self.cum_sizes[s_idx]
            end = self.cum_sizes[s_idx + 1]
            if real_idx < end:
                return mm[real_idx - start]
        raise IndexError(idx)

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
        return (
            torch.from_numpy(x),
            torch.from_numpy(oop_r),
            torch.from_numpy(ip_r),
            torch.from_numpy(oop_y),
            torch.from_numpy(ip_y),
            torch.from_numpy(unblocked),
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


class TurnCfvMlp(nn.Module):
    """DeepStack/ReBeL-style Residual MLP with an outer exact zero-sum pot projection.

    zero_sum="valid_opp" (default): labels are per-hand EVs conditioned on the opponent's *valid*
    range (card removal), so the identity that sums to the pot weights each hand by
    `reach_i * valid_opp_mass_i`. Verified on datagen labels: the weighted sum equals 1.000000
    (max error 0.0), whereas the legacy `reach_i` weights leave a mean 1.1% / max 6.9% pot error.
    zero_sum="legacy": the original projection, kept so old checkpoints reproduce exactly.
    """

    def __init__(self, in_dim: int = 2711, width: int = 768, blocks: int = 4, zero_sum: str = "valid_opp"):
        super().__init__()
        if zero_sum not in ("valid_opp", "legacy"):
            raise ValueError(f"unknown zero_sum mode: {zero_sum}")
        self.zero_sum = zero_sum
        self.in_proj = nn.Linear(in_dim, width)
        self.blocks = nn.ModuleList([ResBlock(width) for _ in range(blocks)])
        self.final_norm = nn.LayerNorm(width)
        self.out_head = nn.Linear(width, NUM_COMBOS * 2)
        inc = torch.zeros(NUM_COMBOS, 52)
        inc[torch.arange(NUM_COMBOS), torch.from_numpy(C0_ARR)] = 1.0
        inc[torch.arange(NUM_COMBOS), torch.from_numpy(C1_ARR)] = 1.0
        # Non-persistent so checkpoints trained before this change still load.
        self.register_buffer("card_inc", inc, persistent=False)
        self.register_buffer("c0_idx", torch.from_numpy(C0_ARR.astype(np.int64)), persistent=False)
        self.register_buffer("c1_idx", torch.from_numpy(C1_ARR.astype(np.int64)), persistent=False)

    def _valid_opp_mass(self, opp_r: torch.Tensor) -> torch.Tensor:
        """Per hand: opponent reach mass that does not share a card with the hand."""
        total = opp_r.sum(dim=1, keepdim=True)
        per_card = opp_r @ self.card_inc
        return total - per_card[:, self.c0_idx] - per_card[:, self.c1_idx] + opp_r

    def forward(
        self,
        x: torch.Tensor,
        oop_r: torch.Tensor,
        ip_r: torch.Tensor,
        unblocked: torch.Tensor,
        return_embedding: bool = False,
    ):
        h = self.in_proj(x)
        for blk in self.blocks:
            h = blk(h)
        emb = F.silu(self.final_norm(h))
        raw = self.out_head(emb)
        raw_oop = raw[:, :NUM_COMBOS] * unblocked
        raw_ip = raw[:, NUM_COMBOS:] * unblocked

        # Outer zero-sum pot-conservation layer (pot = 1.0 in normalized units), always in fp32.
        with torch.autocast(device_type=x.device.type, enabled=False):
            raw_oop = raw_oop.float()
            raw_ip = raw_ip.float()
            oop_r32 = oop_r.float()
            ip_r32 = ip_r.float()
            if self.zero_sum == "valid_opp":
                w_oop = oop_r32 * self._valid_opp_mass(ip_r32)
                w_ip = ip_r32 * self._valid_opp_mass(oop_r32)
            else:
                w_oop, w_ip = oop_r32, ip_r32
            oop_ev = (raw_oop * w_oop).sum(dim=1, keepdim=True) / w_oop.sum(dim=1, keepdim=True).clamp_min(1e-8)
            ip_ev = (raw_ip * w_ip).sum(dim=1, keepdim=True) / w_ip.sum(dim=1, keepdim=True).clamp_min(1e-8)
            drift = (oop_ev + ip_ev - 1.0) * 0.5
            pred_oop = (raw_oop - drift) * unblocked
            pred_ip = (raw_ip - drift) * unblocked

        if return_embedding:
            return pred_oop, pred_ip, emb
        return pred_oop, pred_ip


def compute_loss(
    pred_oop: torch.Tensor,
    pred_ip: torch.Tensor,
    oop_r: torch.Tensor,
    ip_r: torch.Tensor,
    oop_y: torch.Tensor,
    ip_y: torch.Tensor,
    unblocked: torch.Tensor,
) -> torch.Tensor:
    # Masked Huber loss on ALL 1,128 unblocked combos + range-weighted focus
    err_oop = F.huber_loss(pred_oop, oop_y, reduction="none", delta=0.15)
    err_ip = F.huber_loss(pred_ip, ip_y, reduction="none", delta=0.15)

    w_oop = oop_r / oop_r.sum(dim=1, keepdim=True).clamp_min(1e-8)
    w_ip = ip_r / ip_r.sum(dim=1, keepdim=True).clamp_min(1e-8)
    weighted_loss = ((err_oop * w_oop).sum(dim=1) + (err_ip * w_ip).sum(dim=1)).mean()

    unb_denom = unblocked.sum(dim=1, keepdim=True).clamp_min(1.0)
    uniform_loss = (((err_oop + err_ip) * unblocked) / unb_denom).sum(dim=1).mean()
    return 0.65 * weighted_loss + 0.35 * uniform_loss


@torch.no_grad()
def evaluate_with_g_averaging(model: TurnCfvMlp, val_ds: TurnShardDataset, device: torch.device):
    """Evaluates on held-out 400-iter all-river set with exact |G|-stabilizer averaging."""
    model.eval()
    range_abs_errs = []
    combo_abs_errs = []
    spot_weighted_maes = []
    y_true_all = []
    y_pred_all = []
    embeddings = []

    for idx in range(len(val_ds)):
        rec = val_ds._get_rec(idx)
        g_perms = board_canonical_and_stabilizer(rec["board"])
        acc_oop = np.zeros(NUM_COMBOS, dtype=np.float64)
        acc_ip = np.zeros(NUM_COMBOS, dtype=np.float64)
        emb_acc = None

        for p_idx in g_perms:
            x, oop_r, ip_r, _, _, unblocked = val_ds.encode_record(rec, p_idx)
            tx = torch.from_numpy(x).unsqueeze(0).to(device)
            toop = torch.from_numpy(oop_r).unsqueeze(0).to(device)
            tip = torch.from_numpy(ip_r).unsqueeze(0).to(device)
            tunb = torch.from_numpy(unblocked).unsqueeze(0).to(device)
            po, pi, emb = model(tx, toop, tip, tunb, return_embedding=True)
            po_np = po.squeeze(0).cpu().numpy()
            pi_np = pi.squeeze(0).cpu().numpy()
            # Map predictions back to original suit space: orig[old] = pred[perm_k[old]]
            perm_k = PERM_COMBO[p_idx]
            acc_oop += po_np[perm_k]
            acc_ip += pi_np[perm_k]
            emb_np = emb.squeeze(0).cpu().numpy()
            emb_acc = emb_np if emb_acc is None else (emb_acc + emb_np)

        inv_g = 1.0 / len(g_perms)
        pred_oop = acc_oop * inv_g
        pred_ip = acc_ip * inv_g
        embeddings.append(emb_acc * inv_g)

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
        "embeddings": np.stack(embeddings, axis=0),
    }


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
    parser.add_argument("--out", type=str, default="models/turn_mlp_v1.pt")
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

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_bf16 = bool(args.bf16 and device.type == "cuda" and torch.cuda.is_bf16_supported())
    amp_dtype = torch.bfloat16 if use_bf16 else torch.float16
    model = TurnCfvMlp(in_dim=2711, width=args.width, blocks=args.blocks, zero_sum=args.zero_sum).to(device)
    ema_model = copy.deepcopy(model).eval() if args.ema_decay > 0.0 else None
    n_params = sum(p.numel() for p in model.parameters())
    print(
        f"Training TurnCfvMlp ({n_params:,} params) on {device} | dtype={'bf16' if use_bf16 else 'fp16/fp32'} "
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
        for x, oop_r, ip_r, oop_y, ip_y, unb in loader:
            x = x.to(device, non_blocking=True)
            oop_r = oop_r.to(device, non_blocking=True)
            ip_r = ip_r.to(device, non_blocking=True)
            oop_y = oop_y.to(device, non_blocking=True)
            ip_y = ip_y.to(device, non_blocking=True)
            unb = unb.to(device, non_blocking=True)

            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=(device.type == "cuda"), dtype=amp_dtype):
                po, pi = model(x, oop_r, ip_r, unb)
                loss = compute_loss(po, pi, oop_r, ip_r, oop_y, ip_y, unb)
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
                        "zero_sum": args.zero_sum,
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
    ood_embs = []
    with torch.no_grad():
        for x, oop_r, ip_r, _, _, unb in loader:
            _, _, emb = model(x.to(device), oop_r.to(device), ip_r.to(device), unb.to(device), return_embedding=True)
            ood_embs.append(emb.cpu().numpy())
            if sum(a.shape[0] for a in ood_embs) >= 20000:
                break
    train_emb_mat = np.concatenate(ood_embs, axis=0)[:20000]
    lw = LedoitWolf().fit(train_emb_mat)
    val_ev = evaluate_with_g_averaging(model, val_ds, device)
    val_mahal = np.sqrt(np.maximum(0.0, lw.mahalanobis(val_ev["embeddings"])))

    # Persist the detector. Without these arrays the OOD check cannot run anywhere after training.
    ood_path = os.path.splitext(args.out)[0] + ".ood.npz"
    np.savez(
        ood_path,
        mean=lw.location_.astype(np.float32),
        precision=lw.precision_.astype(np.float32),
    )
    ood_threshold = float(np.percentile(val_mahal, 99))

    meta_out = os.path.splitext(args.out)[0] + ".meta.json"
    ranges = train_ds.trained_ranges()
    summary = {
        "abstraction_id": train_ds.abstraction_id,
        "abstraction": ABSTRACTION_NAMES.get(train_ds.abstraction_id, f"abstraction_{train_ds.abstraction_id}"),
        "zero_sum": args.zero_sum,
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
