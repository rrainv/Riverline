#!/usr/bin/env python3
"""Clean-room 169x169 Multi-Seat Preflop EQR + Rake / BB-Ante Equilibrium Solver (NumPy DCFR).

Models a 4-node 2-player preflop subgame (Brown & Sandholm 2019, alpha=1.5, beta=0, gamma=2):
  Opener (IP: BTN / CO / HJ / UTG) opens `open_bb` or folds (0 EV).
    - For earlier seats (CO: 1 non-blind seat behind, HJ: 2, UTG: 3), an explicit intermediate-seat
      wake-up hazard models the probability that a seat between Opener and BB wakes up with a top
      3-bet/iso range before action reaches BB.
  Defender (OOP: BB) faces `open_bb` with `1.0 + ante_bb` posted:
    - Fold: Opener wins `1.0 + 0.5 + ante_bb`; BB nets `-(1.0 + ante_bb)`.
    - Call: Realizes postflop equity with `eqr_ip` / `eqr_oop` on net pot minus rake.
    - 3-Bet to `three_bet_bb`: Opener can Fold, Call (realizes with EQR), or 4-Bet Jam `stack_bb`
      (Defender calls/folds all-in).

Outputs compact 2-decimal frequencies (omitting < 0.01) into
engine/personal-strategy/preflop-eqr.ts and optional --json summary for benchmarks.
"""

import argparse
import json
from pathlib import Path
import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
MATRIX_PATH = ROOT_DIR / "tools" / "data" / "preflop-equity-169x169.json"
TS_OUT_PATH = ROOT_DIR / "engine" / "personal-strategy" / "preflop-eqr.ts"

PROVENANCE_BTN_V1 = "preflop-eqr-dcfr-v1"
PROVENANCE_MULTISEAT_V1 = "preflop-eqr-multiseat-dcfr-v1"


def load_equity_matrix():
    with MATRIX_PATH.open("r", encoding="utf-8") as f:
        data = json.load(f)
    hand_classes = data["handClasses"]
    n = len(hand_classes)
    eq = np.full((n, n), 0.5, dtype=np.float64)
    pairs = np.zeros((n, n), dtype=np.float64)
    upper_eq = data["upperEquity"]
    upper_pairs = data["upperDisjointPairs"]
    for i in range(n):
        for j in range(i, n):
            e = float(upper_eq[i][j - i])
            p = float(upper_pairs[i][j - i])
            eq[i, j] = e
            eq[j, i] = 1.0 - e if i != j else 0.5
            pairs[i, j] = p
            pairs[j, i] = p
    combos = (pairs.sum(axis=1) / 1225.0).round().astype(np.int64)
    assert int(combos.sum()) == 1326
    p_cond = pairs / pairs.sum(axis=1, keepdims=True)
    return hand_classes, combos, eq, pairs, p_cond


def _top_range_mask(
    target_frac: float,
    combos: np.ndarray,
    eq: np.ndarray,
    p_cond: np.ndarray,
) -> tuple[np.ndarray, float]:
    n = len(combos)
    eq_vs_rand = (p_cond * eq).sum(axis=1)
    order = np.argsort(-eq_vs_rand)
    mask = np.zeros(n, dtype=np.float64)
    acc = 0.0
    for idx in order:
        if acc / 1326.0 >= target_frac:
            break
        mask[idx] = 1.0
        acc += combos[idx]
    return mask, acc / 1326.0


def _regret_match(reg: np.ndarray) -> np.ndarray:
    pos = np.maximum(reg, 0.0)
    s = pos.sum(axis=1, keepdims=True)
    return np.where(s > 0.0, pos / np.where(s > 0.0, s, 1.0), 1.0 / reg.shape[1])


def solve_eqr_spot(
    spot_id: str,
    label: str,
    opener_position: str,
    game_format: str,
    stack_bb: float,
    open_bb: float,
    three_bet_bb: float,
    dead_sb_bb: float,
    ante_bb: float,
    rake_pct: float,
    rake_cap_bb: float,
    eqr_ip: float,
    eqr_oop: float,
    provenance_id: str,
    hand_classes: list[str],
    combos: np.ndarray,
    eq: np.ndarray,
    pairs: np.ndarray,
    p_cond: np.ndarray,
    iters: int = 1800,
) -> dict:
    n = len(hand_classes)
    dead_bb = dead_sb_bb + ante_bb

    def net_pot(raw_pot: float) -> float:
        r = min(raw_pot * rake_pct, rake_cap_bb) if rake_pct > 0.0 else 0.0
        return max(0.0, raw_pot - r)

    pot_srp = net_pot(open_bb * 2.0 + dead_bb)
    pot_3b_call = net_pot(three_bet_bb * 2.0 + dead_bb)
    pot_4b_allin = net_pot(stack_bb * 2.0 + dead_bb)

    # Payoff matrices indexed [i=IP(Opener), j=OOP(BB)]
    ip_srp = np.clip(eq * eqr_ip, 0.0, 1.0) * pot_srp - open_bb
    oop_srp = np.clip((1.0 - eq) * eqr_oop, 0.0, 1.0) * pot_srp - (open_bb + ante_bb)

    ip_3bc = np.clip(eq * eqr_ip, 0.0, 1.0) * pot_3b_call - three_bet_bb
    oop_3bc = np.clip((1.0 - eq) * eqr_oop, 0.0, 1.0) * pot_3b_call - (three_bet_bb + ante_bb)

    ip_4bc = eq * pot_4b_allin - stack_bb
    oop_4bc = (1.0 - eq) * pot_4b_allin - (stack_bb + ante_bb)

    ip_steal_bb_fold = 1.0 + dead_bb
    ip_steal_4b_fold = three_bet_bb + dead_bb
    oop_fold_open = -(1.0 + ante_bb)
    oop_steal_3b_fold = open_bb + dead_sb_bb
    oop_fold_4b = -(three_bet_bb + ante_bb)

    # Multi-seat wake-up hazard for seats behind Opener before BB:
    #   Cash: BTN=0 (preserves pure 2-player BTN vs BB baseline), CO=1 (BTN), HJ=2 (CO, BTN), UTG=3 (HJ, CO, BTN)
    #   Tourney BB-ante: includes SB wake-up behind every seat (BTN=1, CO=2, HJ=3, UTG=4)
    if game_format == "tourney_bba":
        seats_between_map = {"BTN": 1, "CO": 2, "HJ": 3, "UTG": 4}
        q_seat = 0.125 if stack_bb >= 80.0 else 0.135
    else:
        seats_between_map = {"BTN": 0, "CO": 1, "HJ": 2, "UTG": 3}
        q_seat = 0.105 if stack_bb >= 80.0 else 0.115
    k_between = seats_between_map[opener_position]
    if k_between > 0:
        wake_mask, actual_q = _top_range_mask(q_seat, combos, eq, p_cond)
        wakeup_prob = 1.0 - (1.0 - actual_q) ** k_between
        wake_pairs = pairs * wake_mask[None, :]
        p_cond_wake = wake_pairs / np.maximum(1e-12, wake_pairs.sum(axis=1, keepdims=True))
        # Facing an intermediate seat 3-bet OOP, opener either folds (-open_bb) or continues OOP
        pot_wake_3b = net_pot(three_bet_bb * 2.0 + 1.5 + ante_bb)
        ev_cont_wake = (p_cond_wake * (np.clip(eq * 0.90, 0.0, 1.0) * pot_wake_3b - three_bet_bb)).sum(axis=1)
        ev_wakeup = np.maximum(-open_bb, ev_cont_wake)
    else:
        wakeup_prob = 0.0
        ev_wakeup = np.zeros(n, dtype=np.float64)

    reach_bb_prob = 1.0 - wakeup_prob

    r_ip_open = np.zeros((n, 2), dtype=np.float64)    # 0: fold, 1: open
    r_oop_def = np.zeros((n, 3), dtype=np.float64)    # 0: fold, 1: call, 2: 3bet
    r_ip_vs3b = np.zeros((n, 3), dtype=np.float64)    # 0: fold, 1: call, 2: 4b_jam
    r_oop_vs4b = np.zeros((n, 2), dtype=np.float64)   # 0: fold, 1: call

    cum_ip_open = np.zeros((n, 2), dtype=np.float64)
    cum_oop_def = np.zeros((n, 3), dtype=np.float64)
    cum_ip_vs3b = np.zeros((n, 3), dtype=np.float64)
    cum_oop_vs4b = np.zeros((n, 2), dtype=np.float64)

    alpha = 1.5
    gamma = 2.0

    for t in range(1, iters + 1):
        pos_w = 1.0 if t == 1 else ((t - 1) ** alpha) / (((t - 1) ** alpha) + 1.0)
        neg_w = 0.5
        sw = t ** gamma  # DCFR: iteration t weighted by t^gamma (matches the Rust core)

        s_open = _regret_match(r_ip_open)
        s_def = _regret_match(r_oop_def)
        s_vs3b = _regret_match(r_ip_vs3b)
        s_vs4b = _regret_match(r_oop_vs4b)

        # --- IP (Opener) regrets ---
        ev_ip_4b_mat = s_vs4b[:, 0][None, :] * ip_steal_4b_fold + s_vs4b[:, 1][None, :] * ip_4bc
        ev_ip_vs3b_0 = np.full((n, n), -open_bb)
        ev_ip_vs3b_1 = ip_3bc
        ev_ip_vs3b_2 = ev_ip_4b_mat
        ev_ip_vs3b_node = (
            s_vs3b[:, 0][:, None] * ev_ip_vs3b_0
            + s_vs3b[:, 1][:, None] * ev_ip_vs3b_1
            + s_vs3b[:, 2][:, None] * ev_ip_vs3b_2
        )

        ev_ip_bb_mat = (
            s_def[:, 0][None, :] * ip_steal_bb_fold
            + s_def[:, 1][None, :] * ip_srp
            + s_def[:, 2][None, :] * ev_ip_vs3b_node
        )
        ev_ip_open = wakeup_prob * ev_wakeup + reach_bb_prob * (p_cond * ev_ip_bb_mat).sum(axis=1)
        ev_ip_cur = s_open[:, 1] * ev_ip_open
        r_ip_open[:, 0] = r_ip_open[:, 0] * np.where(r_ip_open[:, 0] > 0.0, pos_w, neg_w) + (0.0 - ev_ip_cur)
        r_ip_open[:, 1] = r_ip_open[:, 1] * np.where(r_ip_open[:, 1] > 0.0, pos_w, neg_w) + (ev_ip_open - ev_ip_cur)

        w_oop_3b = reach_bb_prob * p_cond * s_def[:, 2][None, :]
        cfv_vs3b_0 = (w_oop_3b * ev_ip_vs3b_0).sum(axis=1)
        cfv_vs3b_1 = (w_oop_3b * ev_ip_vs3b_1).sum(axis=1)
        cfv_vs3b_2 = (w_oop_3b * ev_ip_vs3b_2).sum(axis=1)
        cfv_vs3b_cur = s_vs3b[:, 0] * cfv_vs3b_0 + s_vs3b[:, 1] * cfv_vs3b_1 + s_vs3b[:, 2] * cfv_vs3b_2
        r_ip_vs3b[:, 0] = r_ip_vs3b[:, 0] * np.where(r_ip_vs3b[:, 0] > 0.0, pos_w, neg_w) + (cfv_vs3b_0 - cfv_vs3b_cur)
        r_ip_vs3b[:, 1] = r_ip_vs3b[:, 1] * np.where(r_ip_vs3b[:, 1] > 0.0, pos_w, neg_w) + (cfv_vs3b_1 - cfv_vs3b_cur)
        r_ip_vs3b[:, 2] = r_ip_vs3b[:, 2] * np.where(r_ip_vs3b[:, 2] > 0.0, pos_w, neg_w) + (cfv_vs3b_2 - cfv_vs3b_cur)

        cum_ip_open += sw * s_open
        cum_ip_vs3b += sw * s_open[:, 1][:, None] * s_vs3b

        # --- OOP (BB) regrets (alternating update for faster DCFR convergence) ---
        s_open = _regret_match(r_ip_open)
        s_vs3b = _regret_match(r_ip_vs3b)

        w_ip_open = reach_bb_prob * p_cond * s_open[:, 1][None, :]  # [j=BB, i=IP]
        reach_open = w_ip_open.sum(axis=1)
        ev_oop_fold = reach_open * oop_fold_open
        ev_oop_call = (w_ip_open * oop_srp.T).sum(axis=1)

        ev_oop_vs4b_node = s_vs4b[:, 0][:, None] * oop_fold_4b + s_vs4b[:, 1][:, None] * oop_4bc.T
        ev_oop_3b_mat = (
            s_vs3b[:, 0][None, :] * oop_steal_3b_fold
            + s_vs3b[:, 1][None, :] * oop_3bc.T
            + s_vs3b[:, 2][None, :] * ev_oop_vs4b_node
        )
        ev_oop_3b = (w_ip_open * ev_oop_3b_mat).sum(axis=1)
        ev_oop_cur = s_def[:, 0] * ev_oop_fold + s_def[:, 1] * ev_oop_call + s_def[:, 2] * ev_oop_3b
        r_oop_def[:, 0] = r_oop_def[:, 0] * np.where(r_oop_def[:, 0] > 0.0, pos_w, neg_w) + (ev_oop_fold - ev_oop_cur)
        r_oop_def[:, 1] = r_oop_def[:, 1] * np.where(r_oop_def[:, 1] > 0.0, pos_w, neg_w) + (ev_oop_call - ev_oop_cur)
        r_oop_def[:, 2] = r_oop_def[:, 2] * np.where(r_oop_def[:, 2] > 0.0, pos_w, neg_w) + (ev_oop_3b - ev_oop_cur)

        w_ip_4b = w_ip_open * s_vs3b[:, 2][None, :]
        cfv_vs4b_0 = w_ip_4b.sum(axis=1) * oop_fold_4b
        cfv_vs4b_1 = (w_ip_4b * oop_4bc.T).sum(axis=1)
        cfv_vs4b_cur = s_vs4b[:, 0] * cfv_vs4b_0 + s_vs4b[:, 1] * cfv_vs4b_1
        r_oop_vs4b[:, 0] = r_oop_vs4b[:, 0] * np.where(r_oop_vs4b[:, 0] > 0.0, pos_w, neg_w) + (cfv_vs4b_0 - cfv_vs4b_cur)
        r_oop_vs4b[:, 1] = r_oop_vs4b[:, 1] * np.where(r_oop_vs4b[:, 1] > 0.0, pos_w, neg_w) + (cfv_vs4b_1 - cfv_vs4b_cur)

        cum_oop_def += sw * s_def
        cum_oop_vs4b += sw * s_def[:, 2][:, None] * s_vs4b

    def norm_rows(cum: np.ndarray) -> np.ndarray:
        s = cum.sum(axis=1, keepdims=True)
        return np.where(s > 0.0, cum / np.where(s > 0.0, s, 1.0), 1.0 / cum.shape[1])

    p_open = norm_rows(cum_ip_open)
    p_def = norm_rows(cum_oop_def)
    p_vs3b = norm_rows(cum_ip_vs3b)
    p_vs4b = norm_rows(cum_oop_vs4b)

    # Exact 4-node best-response exploitability check
    w_prior = combos / 1326.0

    # IP best response against fixed OOP (p_def, p_vs4b)
    ev_ip_4b_f = p_vs4b[:, 0][None, :] * ip_steal_4b_fold + p_vs4b[:, 1][None, :] * ip_4bc
    w_oop_3b_f = reach_bb_prob * p_cond * p_def[:, 2][None, :]
    cfv_3b_0 = (w_oop_3b_f * (-open_bb)).sum(axis=1)
    cfv_3b_1 = (w_oop_3b_f * ip_3bc).sum(axis=1)
    cfv_3b_2 = (w_oop_3b_f * ev_ip_4b_f).sum(axis=1)
    ip_vs3b_ev = p_vs3b[:, 0] * cfv_3b_0 + p_vs3b[:, 1] * cfv_3b_1 + p_vs3b[:, 2] * cfv_3b_2
    ip_vs3b_br = np.maximum(np.maximum(cfv_3b_0, cfv_3b_1), cfv_3b_2)

    ev_ip_base = wakeup_prob * ev_wakeup + reach_bb_prob * (
        p_cond * (p_def[:, 0][None, :] * ip_steal_bb_fold + p_def[:, 1][None, :] * ip_srp)
    ).sum(axis=1)
    ip_open_cur = ev_ip_base + ip_vs3b_ev
    ip_open_br = ev_ip_base + ip_vs3b_br
    ip_ev = float((w_prior * (p_open[:, 1] * ip_open_cur)).sum())
    ip_br = float((w_prior * np.maximum(0.0, ip_open_br)).sum())

    # OOP best response against fixed IP (p_open, p_vs3b)
    w_ip_open_f = reach_bb_prob * p_cond * p_open[:, 1][None, :]
    reach_open_f = w_ip_open_f.sum(axis=1)
    oop_fold_f = reach_open_f * oop_fold_open
    oop_call_f = (w_ip_open_f * oop_srp.T).sum(axis=1)

    w_ip_4b_f = w_ip_open_f * p_vs3b[:, 2][None, :]
    cfv_4b_0 = w_ip_4b_f.sum(axis=1) * oop_fold_4b
    cfv_4b_1 = (w_ip_4b_f * oop_4bc.T).sum(axis=1)
    oop_vs4b_ev = p_vs4b[:, 0] * cfv_4b_0 + p_vs4b[:, 1] * cfv_4b_1
    oop_vs4b_br = np.maximum(cfv_4b_0, cfv_4b_1)

    oop_3b_base = (w_ip_open_f * (p_vs3b[:, 0][None, :] * oop_steal_3b_fold + p_vs3b[:, 1][None, :] * oop_3bc.T)).sum(axis=1)
    oop_3b_cur = oop_3b_base + oop_vs4b_ev
    oop_3b_br = oop_3b_base + oop_vs4b_br

    oop_ev = float((w_prior * (p_def[:, 0] * oop_fold_f + p_def[:, 1] * oop_call_f + p_def[:, 2] * oop_3b_cur)).sum())
    oop_br = float((w_prior * np.maximum(np.maximum(oop_fold_f, oop_call_f), oop_3b_br)).sum())
    exploitability = max(0.0, ((ip_br - ip_ev) + (oop_br - oop_ev)) / 2.0)

    ip_open_final = p_open[:, 1]
    oop_call_final = p_def[:, 1]
    oop_3b_final = p_def[:, 2]

    ip_open_pct = round(float((combos * ip_open_final).sum() / 1326.0 * 100.0), 1)
    oop_call_pct = round(float((combos * oop_call_final).sum() / 1326.0 * 100.0), 1)
    oop_3b_pct = round(float((combos * oop_3b_final).sum() / 1326.0 * 100.0), 1)

    return {
        "spotId": spot_id,
        "label": label,
        "openerPosition": opener_position,
        "format": game_format,
        "stackBb": stack_bb,
        "openBb": open_bb,
        "threeBetBb": three_bet_bb,
        "anteBb": ante_bb,
        "rakePct": rake_pct,
        "rakeCapBb": rake_cap_bb,
        "eqrIp": eqr_ip,
        "eqrOop": eqr_oop,
        "ipOpenPct": ip_open_pct,
        "oopCallPct": oop_call_pct,
        "oopThreeBetPct": oop_3b_pct,
        "exploitabilityBb": round(exploitability, 5),
        "provenanceId": provenance_id,
        "ipOpenFreqByClass": {hand_classes[i]: round(float(ip_open_final[i]), 2) for i in range(n) if ip_open_final[i] >= 0.01},
        "oopCallFreqByClass": {hand_classes[i]: round(float(oop_call_final[i]), 2) for i in range(n) if oop_call_final[i] >= 0.01},
        "oopThreeBetFreqByClass": {hand_classes[i]: round(float(oop_3b_final[i]), 2) for i in range(n) if oop_3b_final[i] >= 0.01},
    }


def build_all() -> list[dict]:
    hand_classes, combos, eq, pairs, p_cond = load_equity_matrix()
    specs = [
        # Indices 0 and 1 preserved verbatim for backwards-compatible lookupPreflopEqrSpot(rakePct)
        ("btn_vs_bb_100bb_raked", "BTN vs BB 100bb (5% / 2.5bb rake)", "BTN", "cash", 100.0, 2.5, 10.0, 0.5, 0.0, 0.05, 2.5, 1.06, 0.88, PROVENANCE_BTN_V1),
        ("btn_vs_bb_100bb_unraked", "BTN vs BB 100bb (0% rake home game)", "BTN", "cash", 100.0, 2.5, 10.0, 0.5, 0.0, 0.0, 0.0, 1.06, 0.88, PROVENANCE_BTN_V1),
        # Multi-seat Cash 100bb (5% / 2.5bb rake)
        ("co_vs_bb_100bb_cash", "CO vs BB 100bb Cash (5% / 2.5bb rake)", "CO", "cash", 100.0, 2.5, 10.0, 0.5, 0.0, 0.05, 2.5, 1.05, 0.88, PROVENANCE_MULTISEAT_V1),
        ("hj_vs_bb_100bb_cash", "HJ vs BB 100bb Cash (5% / 2.5bb rake)", "HJ", "cash", 100.0, 2.5, 10.0, 0.5, 0.0, 0.05, 2.5, 1.04, 0.88, PROVENANCE_MULTISEAT_V1),
        ("utg_vs_bb_100bb_cash", "UTG vs BB 100bb Cash (5% / 2.5bb rake)", "UTG", "cash", 100.0, 2.5, 10.0, 0.5, 0.0, 0.05, 2.5, 1.03, 0.88, PROVENANCE_MULTISEAT_V1),
        # Multi-seat Cash 40bb (5% / 2.5bb rake)
        ("btn_vs_bb_40bb_cash", "BTN vs BB 40bb Cash (5% / 2.5bb rake)", "BTN", "cash", 40.0, 2.2, 8.4, 0.5, 0.0, 0.05, 2.5, 1.05, 0.90, PROVENANCE_MULTISEAT_V1),
        ("co_vs_bb_40bb_cash", "CO vs BB 40bb Cash (5% / 2.5bb rake)", "CO", "cash", 40.0, 2.2, 8.4, 0.5, 0.0, 0.05, 2.5, 1.04, 0.90, PROVENANCE_MULTISEAT_V1),
        ("hj_vs_bb_40bb_cash", "HJ vs BB 40bb Cash (5% / 2.5bb rake)", "HJ", "cash", 40.0, 2.2, 8.4, 0.5, 0.0, 0.05, 2.5, 1.03, 0.90, PROVENANCE_MULTISEAT_V1),
        ("utg_vs_bb_40bb_cash", "UTG vs BB 40bb Cash (5% / 2.5bb rake)", "UTG", "cash", 40.0, 2.2, 8.4, 0.5, 0.0, 0.05, 2.5, 1.02, 0.90, PROVENANCE_MULTISEAT_V1),
        # Multi-seat Tourney BB-Ante 40bb (0% rake, 1.0 bb ante)
        ("btn_vs_bb_40bb_tourney_bba", "BTN vs BB 40bb Tourney BB-Ante (2.5bb pot)", "BTN", "tourney_bba", 40.0, 2.2, 8.4, 0.5, 1.0, 0.0, 0.0, 1.05, 0.90, PROVENANCE_MULTISEAT_V1),
        ("co_vs_bb_40bb_tourney_bba", "CO vs BB 40bb Tourney BB-Ante (2.5bb pot)", "CO", "tourney_bba", 40.0, 2.2, 8.4, 0.5, 1.0, 0.0, 0.0, 1.04, 0.90, PROVENANCE_MULTISEAT_V1),
        ("hj_vs_bb_40bb_tourney_bba", "HJ vs BB 40bb Tourney BB-Ante (2.5bb pot)", "HJ", "tourney_bba", 40.0, 2.2, 8.4, 0.5, 1.0, 0.0, 0.0, 1.03, 0.90, PROVENANCE_MULTISEAT_V1),
        ("utg_vs_bb_40bb_tourney_bba", "UTG vs BB 40bb Tourney BB-Ante (2.5bb pot)", "UTG", "tourney_bba", 40.0, 2.2, 8.4, 0.5, 1.0, 0.0, 0.0, 1.02, 0.90, PROVENANCE_MULTISEAT_V1),
        # Multi-seat Tourney BB-Ante 100bb (0% rake, 1.0 bb ante)
        ("btn_vs_bb_100bb_tourney_bba", "BTN vs BB 100bb Tourney BB-Ante (2.5bb pot)", "BTN", "tourney_bba", 100.0, 2.5, 10.0, 0.5, 1.0, 0.0, 0.0, 1.06, 0.88, PROVENANCE_MULTISEAT_V1),
        ("co_vs_bb_100bb_tourney_bba", "CO vs BB 100bb Tourney BB-Ante (2.5bb pot)", "CO", "tourney_bba", 100.0, 2.5, 10.0, 0.5, 1.0, 0.0, 0.0, 1.05, 0.88, PROVENANCE_MULTISEAT_V1),
        ("hj_vs_bb_100bb_tourney_bba", "HJ vs BB 100bb Tourney BB-Ante (2.5bb pot)", "HJ", "tourney_bba", 100.0, 2.5, 10.0, 0.5, 1.0, 0.0, 0.0, 1.04, 0.88, PROVENANCE_MULTISEAT_V1),
        ("utg_vs_bb_100bb_tourney_bba", "UTG vs BB 100bb Tourney BB-Ante (2.5bb pot)", "UTG", "tourney_bba", 100.0, 2.5, 10.0, 0.5, 1.0, 0.0, 0.0, 1.03, 0.88, PROVENANCE_MULTISEAT_V1),
    ]
    spots = []
    for sp in specs:
        spots.append(
            solve_eqr_spot(
                *sp,
                hand_classes=hand_classes,
                combos=combos,
                eq=eq,
                pairs=pairs,
                p_cond=p_cond,
            )
        )
    return spots


def emit_ts(spots: list[dict]) -> str:
    lines = [
        "import { deepFreeze } from '../freeze';",
        "",
        "export type PreflopEqrSeat = 'BTN' | 'CO' | 'HJ' | 'UTG';",
        "export type PreflopEqrFormat = 'cash' | 'tourney_bba';",
        "export type PreflopEqrProvenanceId = 'preflop-eqr-dcfr-v1' | 'preflop-eqr-multiseat-dcfr-v1';",
        "",
        "export interface PreflopEqrSolvedSpot {",
        "  readonly spotId: string;",
        "  readonly label: string;",
        "  readonly openerPosition: PreflopEqrSeat;",
        "  readonly format: PreflopEqrFormat;",
        "  readonly stackBb: number;",
        "  readonly openBb: number;",
        "  readonly threeBetBb: number;",
        "  readonly anteBb: number;",
        "  readonly rakePct: number;",
        "  readonly rakeCapBb: number;",
        "  readonly eqrIp: number;",
        "  readonly eqrOop: number;",
        "  readonly ipOpenPct: number;",
        "  readonly oopCallPct: number;",
        "  readonly oopThreeBetPct: number;",
        "  readonly exploitabilityBb: number;",
        "  readonly provenanceId: PreflopEqrProvenanceId;",
        "  readonly ipOpenFreqByClass: Readonly<Record<string, number>>;",
        "  readonly oopCallFreqByClass: Readonly<Record<string, number>>;",
        "  readonly oopThreeBetFreqByClass: Readonly<Record<string, number>>;",
        "}",
        "",
        "export const PREFLOP_EQR_PROVENANCE_LEDGER = Object.freeze({",
        "  'preflop-eqr-dcfr-v1': Object.freeze({",
        "    provenanceId: 'preflop-eqr-dcfr-v1' as const,",
        "    label: 'Estimated · 169x169 BTN vs BB EQR + Rake DCFR',",
        "    derivation: 'solved_pilot' as const,",
        "    licenceNote: 'Clean-room 4-node 169x169 DCFR with scalar IP/OOP EQR and cash rake model.',",
        "  }),",
        "  'preflop-eqr-multiseat-dcfr-v1': Object.freeze({",
        "    provenanceId: 'preflop-eqr-multiseat-dcfr-v1' as const,",
        "    label: 'Estimated · Multi-Seat (UTG/HJ/CO/BTN vs BB) EQR DCFR (40/100 bb Cash & BBA)',",
        "    derivation: 'solved_pilot' as const,",
        "    licenceNote: 'Clean-room 4-node 169x169 DCFR with intermediate-seat wake-up hazard across 40 bb & 100 bb cash and BB-ante MTT.',",
        "  }),",
        "});",
        "",
        "/**",
        " * Offline 169x169 Multi-Seat Preflop EQR + Rake / BB-Ante equilibrium spots solved via",
        " * tools/preflop_eqr_solve.py over tools/data/preflop-equity-169x169.json.",
        " */",
        "export const PREFLOP_EQR_SPOTS: readonly PreflopEqrSolvedSpot[] = Object.freeze([",
    ]
    for s in spots:
        lines.append(f"  deepFreeze<PreflopEqrSolvedSpot>({json.dumps(s, separators=(',', ':'))}),")
    lines.extend([
        "]);",
        "",
        "export function lookupPreflopEqrSpot(rakePct: number): PreflopEqrSolvedSpot {",
        "  return rakePct > 0 ? PREFLOP_EQR_SPOTS[0]! : PREFLOP_EQR_SPOTS[1]!;",
        "}",
        "",
        "export function lookupMultiSeatPreflopEqrSpot(params: {",
        "  readonly openerPosition: PreflopEqrSeat;",
        "  readonly stackBb: number;",
        "  readonly format?: PreflopEqrFormat;",
        "  readonly rakePct?: number;",
        "}): PreflopEqrSolvedSpot {",
        "  const fmt: PreflopEqrFormat = params.format ?? 'cash';",
        "  if (fmt === 'cash' && params.openerPosition === 'BTN' && params.stackBb >= 70 && params.rakePct === 0) {",
        "    return PREFLOP_EQR_SPOTS[1]!;",
        "  }",
        "  const candidates = PREFLOP_EQR_SPOTS.filter(",
        "    (s) =>",
        "      s.openerPosition === params.openerPosition &&",
        "      s.format === fmt &&",
        "      (fmt === 'tourney_bba' || params.rakePct === undefined || (params.rakePct > 0 ? s.rakePct > 0 : s.rakePct === 0)),",
        "  );",
        "  const pool = candidates.length > 0 ? candidates : PREFLOP_EQR_SPOTS.filter((s) => s.openerPosition === params.openerPosition && s.format === fmt);",
        "  let best = pool[0] ?? PREFLOP_EQR_SPOTS[0]!;",
        "  let bestDiff = Math.abs(best.stackBb - params.stackBb);",
        "  for (const spot of pool) {",
        "    const diff = Math.abs(spot.stackBb - params.stackBb);",
        "    if (diff < bestDiff) {",
        "      best = spot;",
        "      bestDiff = diff;",
        "    }",
        "  }",
        "  return best;",
        "}",
        "",
    ])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    spots = build_all()
    if args.write or not args.json:
        TS_OUT_PATH.write_text(emit_ts(spots), encoding="utf-8")
        print(f"Wrote {TS_OUT_PATH} ({TS_OUT_PATH.stat().st_size} bytes)")
    if args.json:
        summary = [{k: v for k, v in s.items() if not k.endswith("ByClass")} for s in spots]
        print(json.dumps(summary, indent=2))
    else:
        for s in spots:
            print(
                f"{s['spotId']:<28} | Open {s['ipOpenPct']:5.1f}% | Call {s['oopCallPct']:5.1f}% | 3b {s['oopThreeBetPct']:4.1f}% | expl={s['exploitabilityBb']:.5f} bb"
            )


if __name__ == "__main__":
    main()
