#!/usr/bin/env python3
"""
Depth-Limited Flop DCFR Solver powered by Riverline's trained turn model (GTX 1660 Super).
Matches `crates/riverline-solver/examples/golden_flop.rs` (`golden_v1` tree & compact ranges)
so its output strategy can be scored directly with `golden_flop --lock-strategy <out>`.

Usage (on Desktop GTX 1660 Super):
  python tools/solve_flop_with_mlp.py \
    --model models/turn_mlp_25k.pt \
    --flop 0 --iters 200 --refresh-every 5 \
    --out data/golden_flops/mlp_flop0_strat.txt
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import torch

from train_turn_mlp import (
    C0_ARR,
    C1_ARR,
    NUM_COMBOS,
    PERM_CARD,
    PERM_COMBO,
    TurnCfvBase,
    board_canonical_and_stabilizer,
    build_model,
)

GOLDEN_FLOPS = [
    ("dry_a72r", ["As", "7d", "2c"], 12.0, 42.0),
    ("wet_jt7tt", ["Js", "Ts", "7d"], 12.0, 42.0),
    ("paired_kk4r", ["Ks", "Kd", "4c"], 12.0, 42.0),
    ("mono_q83h", ["Qh", "8h", "3h"], 12.0, 42.0),
    ("low_876r", ["8s", "7d", "6c"], 12.0, 42.0),
    ("broadway_kq9tt", ["Ks", "Qs", "9c"], 12.0, 42.0),
    ("mid_952tt", ["9h", "5h", "2c"], 12.0, 42.0),
    ("paired_tt3r", ["Ts", "Td", "3c"], 12.0, 42.0),
]

RANK_MAP = {c: i for i, c in enumerate("23456789TJQKA")}
SUIT_MAP = {"c": 0, "d": 1, "h": 2, "s": 3}


def parse_card(s: str) -> int:
    return RANK_MAP[s[0]] * 4 + SUIT_MAP[s[1]]


def combo_idx_1326(c0: int, c1: int) -> int:
    a, b = (c0, c1) if c0 < c1 else (c1, c0)
    return a * (103 - a) // 2 + (b - a - 1)


def build_compact_ranges(board: List[int]):
    blocked = set(board)
    c0s, c1s, idx1326, oop_w, ip_w = [], [], [], [], []
    for c0 in range(52):
        if c0 in blocked:
            continue
        for c1 in range(c0 + 1, 52):
            if c1 in blocked:
                continue
            r0, r1 = c0 // 4, c1 // 4
            hi, lo = max(r0, r1), min(r0, r1)
            suited = (c0 % 4) == (c1 % 4)
            pair = r0 == r1
            in_oop = (
                (pair and hi >= 5)
                or (suited and hi == 12 and (lo >= 8 or lo in (2, 3)))
                or (suited and hi >= 8 and lo >= 7)
                or (suited and hi == lo + 1 and hi >= 6)
                or ((not suited) and hi == 12 and lo >= 10)
            )
            in_ip = (
                (pair and 4 <= hi <= 10)
                or (suited and hi == 12 and 8 <= lo <= 10)
                or (suited and hi == 11 and lo >= 8)
                or (suited and hi == 10 and lo >= 8)
                or (suited and hi == lo + 1 and 5 <= hi <= 9)
                or ((not suited) and hi in (11, 12) and lo == 10)
            )
            if in_oop or in_ip:
                c0s.append(c0)
                c1s.append(c1)
                idx1326.append(combo_idx_1326(c0, c1))
                oop_w.append(1.0 if in_oop else 0.0)
                ip_w.append(1.0 if in_ip else 0.0)
    oop = np.array(oop_w, dtype=np.float64)
    ip = np.array(ip_w, dtype=np.float64)
    oop /= oop.sum()
    ip /= ip.sum()
    return (
        np.array(c0s, dtype=np.int64),
        np.array(c1s, dtype=np.int64),
        np.array(idx1326, dtype=np.int64),
        oop,
        ip,
    )


def build_golden_v1_tree(pot_bb: float, eff_stack_bb: float):
    """Exact mirror of Rust `build_street_tree(pot, eff, &[0.66], &[1.0], 1, true)`."""
    nodes = []

    def snap_half(x: float) -> float:
        return round(x * 2.0) * 0.5

    def rec(player, inv0, inv1, raises_used, facing_bet, checked_once):
        nid = len(nodes)
        nodes.append(
            {
                "id": nid,
                "is_terminal": False,
                "player": player,
                "reason": 0,
                "inv0": inv0,
                "inv1": inv1,
                "next": [],
            }
        )
        my_inv = inv0 if player == 0 else inv1
        opp_inv = inv1 if player == 0 else inv0
        to_call = max(0.0, opp_inv - my_inv)
        rem_stack = max(0.0, eff_stack_bb - my_inv)
        cur_pot = pot_bb + inv0 + inv1
        opp = 1 - player
        nexts = []

        if not facing_bet:
            if checked_once:
                tid = len(nodes)
                nodes.append(
                    {"id": tid, "is_terminal": True, "player": player, "reason": 1, "inv0": inv0, "inv1": inv1, "next": []}
                )
                nexts.append(tid)
            else:
                nexts.append(rec(opp, inv0, inv1, raises_used, False, True))
            seen = []
            for pct in (0.66,):
                amt = max(1.0, snap_half(cur_pot * pct))
                if amt >= rem_stack - 0.25:
                    amt = rem_stack
                if amt > 0.0 and not any(abs(s - amt) < 0.05 for s in seen):
                    seen.append(amt)
            if rem_stack > 0.0 and not any(abs(s - rem_stack) < 0.05 for s in seen):
                seen.append(rem_stack)
            seen.sort()
            for amt in seen:
                n0, n1 = (inv0 + amt, inv1) if player == 0 else (inv0, inv1 + amt)
                nexts.append(rec(opp, n0, n1, raises_used, True, False))
        else:
            fid = len(nodes)
            nodes.append(
                {"id": fid, "is_terminal": True, "player": player, "reason": 0, "inv0": inv0, "inv1": inv1, "next": []}
            )
            nexts.append(fid)

            call_add = min(to_call, rem_stack)
            c0, c1 = (inv0 + call_add, inv1) if player == 0 else (inv0, inv1 + call_add)
            cid = len(nodes)
            nodes.append(
                {"id": cid, "is_terminal": True, "player": player, "reason": 1, "inv0": c0, "inv1": c1, "next": []}
            )
            nexts.append(cid)

            if raises_used < 1 and rem_stack > to_call + 0.25:
                pot_after_call = cur_pot + to_call
                min_r = opp_inv + max(1.0, to_call)
                seen = []
                for pct in (1.0,):
                    rto = max(min_r, snap_half(opp_inv + pot_after_call * pct))
                    if rto >= eff_stack_bb - 0.25:
                        rto = eff_stack_bb
                    if rto > opp_inv + 0.25 and not any(abs(s - rto) < 0.05 for s in seen):
                        seen.append(rto)
                if not any(abs(s - eff_stack_bb) < 0.05 for s in seen):
                    seen.append(eff_stack_bb)
                seen.sort()
                for rto in seen:
                    n0, n1 = (rto, inv1) if player == 0 else (inv0, rto)
                    nexts.append(rec(opp, n0, n1, raises_used + 1, True, False))

        nodes[nid]["next"] = nexts
        return nid

    rec(0, 0.0, 0.0, 0, False, False)
    return nodes


@torch.no_grad()
def query_mlp_over_49_turns(
    model: TurnCfvBase,
    device: torch.device,
    flop_board: List[int],
    turn_cards: List[int],
    pot_at_turn: float,
    rem_stack: float,
    fc0: np.ndarray,
    fc1: np.ndarray,
    idx1326: np.ndarray,
    oop_reach_flop: np.ndarray,
    ip_reach_flop: np.ndarray,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Queries the trained turn model across all 49 turn cards in one batched GPU pass
    (averaging over each turn board's canonical stabilizer G) and returns per-flop-combo
    turn-start EVs (in bb, averaged over non-colliding turns).
    """
    r_flop = len(fc0)
    spr = rem_stack / max(pot_at_turn, 1e-6)
    xs, oop_rs, ip_rs, unbs = [], [], [], []
    meta = []  # (turn_idx, p_idx)

    for ti, tc in enumerate(turn_cards):
        board4 = np.array([flop_board[0], flop_board[1], flop_board[2], tc], dtype=np.int64)
        valid_f = (fc0 != tc) & (fc1 != tc)
        oop_1326 = np.zeros(NUM_COMBOS, dtype=np.float32)
        ip_1326 = np.zeros(NUM_COMBOS, dtype=np.float32)
        ov = oop_reach_flop[valid_f]
        iv = ip_reach_flop[valid_f]
        os_sum = ov.sum()
        is_sum = iv.sum()
        if os_sum > 1e-12:
            oop_1326[idx1326[valid_f]] = (ov / os_sum).astype(np.float32)
        if is_sum > 1e-12:
            ip_1326[idx1326[valid_f]] = (iv / is_sum).astype(np.float32)

        g_perms = board_canonical_and_stabilizer(board4)
        ranks = board4 // 4
        suits = board4 % 4
        paired = 1.0 if len(set(ranks.tolist())) < 4 else 0.0
        max_suit = max(np.bincount(suits, minlength=4).tolist()) / 4.0
        scalars = np.array(
            [math.log1p(spr), 1.0 / (1.0 + spr), math.log1p(pot_at_turn) / 5.0, 0.0, 0.0, paired, max_suit],
            dtype=np.float32,
        )

        for p_idx in g_perms:
            perm_c = PERM_CARD[p_idx]
            perm_k = PERM_COMBO[p_idx]
            pb = perm_c[board4]
            boh = np.zeros(52, dtype=np.float32)
            boh[pb] = 1.0
            blocked = np.zeros(52, dtype=bool)
            blocked[pb] = True
            unb = (~(blocked[C0_ARR] | blocked[C1_ARR])).astype(np.float32)

            pr_o = np.zeros(NUM_COMBOS, dtype=np.float32)
            pr_i = np.zeros(NUM_COMBOS, dtype=np.float32)
            pr_o[perm_k] = oop_1326
            pr_i[perm_k] = ip_1326
            xs.append(np.concatenate([pr_o, pr_i, boh, scalars], axis=0))
            oop_rs.append(pr_o)
            ip_rs.append(pr_i)
            unbs.append(unb)
            meta.append((ti, p_idx, len(g_perms)))

    tx = torch.from_numpy(np.stack(xs)).to(device)
    to = torch.from_numpy(np.stack(oop_rs)).to(device)
    ti_t = torch.from_numpy(np.stack(ip_rs)).to(device)
    tu = torch.from_numpy(np.stack(unbs)).to(device)
    po, pi = model(tx, to, ti_t, tu)
    po_np = po.cpu().numpy()
    pi_np = pi.cpu().numpy()

    oop_acc = np.zeros(r_flop, dtype=np.float64)
    ip_acc = np.zeros(r_flop, dtype=np.float64)
    cnt = np.zeros(r_flop, dtype=np.float64)

    for b_idx, (t_i, p_idx, g_len) in enumerate(meta):
        tc = turn_cards[t_i]
        perm_k = PERM_COMBO[p_idx]
        orig_o = po_np[b_idx][perm_k] * pot_at_turn
        orig_i = pi_np[b_idx][perm_k] * pot_at_turn
        # Physical bounds [-rem_stack, pot_at_turn + rem_stack] (never [0, 1]*pot!)
        orig_o = np.clip(orig_o, -rem_stack, pot_at_turn + rem_stack)
        orig_i = np.clip(orig_i, -rem_stack, pot_at_turn + rem_stack)

        valid_f = (fc0 != tc) & (fc1 != tc)
        inv_g = 1.0 / g_len
        oop_acc[valid_f] += orig_o[idx1326[valid_f]] * inv_g
        ip_acc[valid_f] += orig_i[idx1326[valid_f]] * inv_g
        cnt[valid_f] += inv_g

    oop_ev = np.where(cnt > 1e-9, oop_acc / np.maximum(cnt, 1e-9), pot_at_turn * 0.5)
    ip_ev = np.where(cnt > 1e-9, ip_acc / np.maximum(cnt, 1e-9), pot_at_turn * 0.5)
    return oop_ev, ip_ev


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True, help="Trained TurnCfvMlp .pt checkpoint")
    parser.add_argument("--flop", type=int, default=0, help="Golden flop index 0..7")
    parser.add_argument("--iters", type=int, default=200)
    parser.add_argument("--refresh-every", type=int, default=5)
    parser.add_argument("--out", required=True, help="Output locked-strategy text path")
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(args.model, map_location=device, weights_only=False)
    if ckpt.get("abstraction_id") != 1:
        raise ValueError(f"Expected golden_v1 abstraction_id=1, got {ckpt.get('abstraction_id')}")
    # Checkpoints without `zero_sum` predate the valid-opponent projection and use the legacy one.
    model = build_model(
        ckpt.get("arch", "flat"), ckpt["width"], ckpt["blocks"], ckpt.get("zero_sum", "legacy"),
        ckpt.get("ds_width", 128), ckpt.get("ds_rounds", 2),
    ).to(device)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    name, board_strs, pot_bb, eff_stack_bb = GOLDEN_FLOPS[args.flop % len(GOLDEN_FLOPS)]
    board = [parse_card(c) for c in board_strs]
    turn_cards = [c for c in range(52) if c not in board]
    fc0, fc1, idx1326, oop_prior, ip_prior = build_compact_ranges(board)
    r = len(fc0)
    nodes = build_golden_v1_tree(pot_bb, eff_stack_bb)

    # Precompute disjointness mask for fast O(R^2) exact card-removal valid_opp (R ~ 180 is instant in NumPy)
    disjoint = (
        (fc0[:, None] != fc0[None, :])
        & (fc0[:, None] != fc1[None, :])
        & (fc1[:, None] != fc0[None, :])
        & (fc1[:, None] != fc1[None, :])
    ).astype(np.float64)

    # EMA reaches & cached neural leaf EVs per showdown leaf
    leaf_oop_ema: Dict[int, np.ndarray] = {}
    leaf_ip_ema: Dict[int, np.ndarray] = {}
    leaf_ev: Dict[int, Tuple[np.ndarray, np.ndarray]] = {}
    for nd in nodes:
        if nd["is_terminal"] and nd["reason"] == 1:
            leaf_oop_ema[nd["id"]] = oop_prior.copy()
            leaf_ip_ema[nd["id"]] = ip_prior.copy()

    def refresh_leaves():
        for nd in nodes:
            if not (nd["is_terminal"] and nd["reason"] == 1):
                continue
            nid = nd["id"]
            # C5 prior floor (0.98 * EMA + 0.02 * prior) so zero-reach leaves never feed all-zeros
            o_q = 0.98 * leaf_oop_ema[nid] + 0.02 * oop_prior
            i_q = 0.98 * leaf_ip_ema[nid] + 0.02 * ip_prior
            pot_t = pot_bb + nd["inv0"] + nd["inv1"]
            rem_s = max(0.0, eff_stack_bb - nd["inv0"])
            leaf_ev[nid] = query_mlp_over_49_turns(
                model, device, board, turn_cards, pot_t, rem_s, fc0, fc1, idx1326, o_q, i_q
            )

    refresh_leaves()

    reg = {nd["id"]: np.zeros((len(nd["next"]), r), dtype=np.float64) for nd in nodes if not nd["is_terminal"]}
    cum = {nd["id"]: np.zeros((len(nd["next"]), r), dtype=np.float64) for nd in nodes if not nd["is_terminal"]}

    def traverse(nid: int, traverser: int, own: np.ndarray, opp: np.ndarray, pd: float, nd_disc: float, sw: float) -> np.ndarray:
        node = nodes[nid]
        if node["is_terminal"]:
            valid_opp = disjoint @ opp
            if node["reason"] == 0:
                if node["player"] == 0:
                    pay = -node["inv0"] if traverser == 0 else (pot_bb + node["inv0"])
                else:
                    pay = (pot_bb + node["inv1"]) if traverser == 0 else -node["inv1"]
                return pay * valid_opp
            if traverser == 0:
                leaf_ip_ema[nid] = 0.85 * leaf_ip_ema[nid] + 0.15 * opp
            else:
                leaf_oop_ema[nid] = 0.85 * leaf_oop_ema[nid] + 0.15 * opp
            ev_vec = leaf_ev[nid][0] if traverser == 0 else leaf_ev[nid][1]
            return (ev_vec - node["inv0"]) * valid_opp

        na = len(node["next"])
        r_mat = reg[nid]
        pos = np.maximum(0.0, r_mat)
        ps = pos.sum(axis=0)
        sig = np.where(ps[None, :] > 0.0, pos / np.maximum(ps[None, :], 1e-12), 1.0 / na)

        if node["player"] == traverser:
            out = np.zeros(r, dtype=np.float64)
            acfvs = []
            for a, cid in enumerate(node["next"]):
                next_own = own * sig[a]
                cum[nid][a] += sw * next_own
                cfv = traverse(cid, traverser, next_own, opp, pd, nd_disc, sw)
                out += sig[a] * cfv
                acfvs.append(cfv)
            for a, cfv in enumerate(acfvs):
                prev = r_mat[a]
                r_mat[a] = np.where(prev >= 0.0, prev * pd, prev * nd_disc) + (cfv - out)
            return out
        else:
            out = np.zeros(r, dtype=np.float64)
            for a, cid in enumerate(node["next"]):
                out += traverse(cid, traverser, own, opp * sig[a], pd, nd_disc, sw)
            return out

    unit = np.ones(r, dtype=np.float64)
    for t in range(1, args.iters + 1):
        pd = 1.0 if t == 1 else ((t - 1.0) ** 1.5) / (((t - 1.0) ** 1.5) + 1.0)
        nd_disc = 1.0 if t == 1 else 0.5
        sw = (t / (t + 1.0)) ** 2.0
        traverse(0, 0, unit, ip_prior, pd, nd_disc, sw)
        traverse(0, 1, unit, oop_prior, pd, nd_disc, sw)
        if t % args.refresh_every == 0:
            refresh_leaves()

    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(f"# flop={name} model={args.model} iters={args.iters} r={r}\n")
        for nd in nodes:
            if nd["is_terminal"]:
                continue
            nid = nd["id"]
            c_mat = cum[nid]
            s = c_mat.sum(axis=0)
            na = len(nd["next"])
            avg = np.where(s[None, :] > 0.0, c_mat / np.maximum(s[None, :], 1e-12), 1.0 / na)
            flat = " ".join(f"{v:.6f}" for v in avg.reshape(-1))
            f.write(f"{nid} {flat}\n")
    print(f"Wrote MLP depth-limited Flop strategy -> {args.out} ({name}, R={r}, iters={args.iters})")


if __name__ == "__main__":
    main()
