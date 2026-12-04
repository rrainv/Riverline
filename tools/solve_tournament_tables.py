#!/usr/bin/env python3
"""
Clean-room 169x169 DCFR solver (Brown & Sandholm 2019, alpha=1.5, beta=0, gamma=2)
using tools/data/preflop-equity-169x169.json + NumPy vectorization to generate:
  1. BB-Ante Push/Fold subgames (2.5 BB starting pot: 0.5 SB + 1 BB + 1 BB ante)
     for SB vs BB (4, 6, 8, 10, 12 bb), BTN vs BB (6, 8, 10, 12 bb, single-caller model),
     and CO / HJ vs BB (6, 8, 10, 12 bb, effective-defender model with intermediate-seat wake-up hazard).
  2. BB-Ante 3-Bet Reshove subgames (15, 20, 25 bb) across 3 matchups:
     - bb_vs_btn: BB 3-bet jams vs BTN 2.2 bb open (top 44%)
     - sb_vs_btn: SB 3-bet jams vs BTN 2.2 bb open (top 44%) with BB wake-up hazard
     - bb_vs_co:  BB 3-bet jams vs CO  2.2 bb open (top 28%)
  3. Nodal-locked pool-tuned EQR preflop spots (standard, loose_calling, tight_passive at 20, 40, 100 bb).

Outputs engine/personal-strategy/tournament-tables.ts (compact 2-decimal rounded frequencies
to stay well inside the Vite <500 kB chunk cap) or JSON via --json for benchmark verification.
"""

import argparse
import json
from pathlib import Path
import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
MATRIX_PATH = ROOT_DIR / "tools" / "data" / "preflop-equity-169x169.json"
TS_OUT_PATH = ROOT_DIR / "engine" / "personal-strategy" / "tournament-tables.ts"

PROVENANCE_BBA_PUSHFOLD = "tourney-bba-pushfold-dcfr-v1"
PROVENANCE_BBA_RESHOVE = "tourney-bba-reshove-dcfr-v1"
PROVENANCE_POOL_EQR = "tourney-pool-eqr-dcfr-v1"


def load_matrix():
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


def solve_pushfold_bba(
    stack_bb: float,
    jammer_pos: str,
    hand_classes: list[str],
    combos: np.ndarray,
    eq: np.ndarray,
    pairs: np.ndarray,
    p_cond: np.ndarray,
    iters: int = 2500,
) -> dict:
    """
    Exact 2-player effective-defender all-in DCFR with 1 BB Big-Blind Ante (2.5 BB starting pot).
    - SB vs BB: SB has posted 0.5, BB has posted 1.0 + 1.0 ante (dead in pot).
    - BTN vs BB: single-caller model assuming SB folded 0.5 dead + 1.0 BB ante dead.
    - CO vs BB (k=2 intermediate seats: BTN, SB) and HJ vs BB (k=3 intermediate seats: CO, BTN, SB):
      honest 2-player effective-defender reduction where intermediate seats wake up with probability
      w = 1 - (1 - q_seat)^k holding a top-q_seat calling range; with probability (1 - w) all
      intermediate seats fold and BB faces the jam in the 2.5 BB ante pot. Because the wake-up branch
      is independent of BB's action, the 2-player game is strategically equivalent to a strictly
      constant-sum game and converges to < 0.0001 bb exploitability.
    """
    n = len(hand_classes)
    wakeup_prob = 0.0
    ev_wakeup = np.zeros(n, dtype=np.float64)

    if jammer_pos == "SB":
        jam_fold_ev = -0.5
        jam_steal_ev = 2.0  # wins BB (1.0) + BB ante (1.0)
        call_pot = 2.0 * stack_bb + 1.0
        jam_call_payoff = eq * call_pot - stack_bb
        bb_fold_ev = -2.0
        bb_call_payoff = (1.0 - eq) * call_pot - (stack_bb + 1.0)
    else:
        # BTN, CO, HJ vs BB with SB 0.5 dead + 1.0 BB ante dead when reaching BB
        jam_fold_ev = 0.0
        jam_steal_ev = 2.5
        call_pot = 2.0 * stack_bb + 1.5
        jam_call_payoff = eq * call_pot - stack_bb
        bb_fold_ev = -2.0
        bb_call_payoff = (1.0 - eq) * call_pot - (stack_bb + 1.0)

        if jammer_pos in ("CO", "HJ"):
            k_between = 2 if jammer_pos == "CO" else 3
            # Stack-dependent intermediate-seat wake-up calling frequency (top ~20.5% at 6bb -> ~13% at 12bb)
            q_target = float(np.clip(0.28 - 0.0125 * stack_bb, 0.11, 0.22))
            wake_mask, actual_q = _top_range_mask(q_target, combos, eq, p_cond)
            wakeup_prob = 1.0 - (1.0 - actual_q) ** k_between
            wake_pairs = pairs * wake_mask[None, :]
            p_cond_wake = wake_pairs / np.maximum(1e-12, wake_pairs.sum(axis=1, keepdims=True))
            # Dead blinds+ante when an intermediate seat calls: 2.5 BB for CO/BTN callers, 2.0 BB for SB caller
            dead_wake = ((k_between - 1) * 2.5 + 2.0) / k_between
            ev_wakeup = (p_cond_wake * (eq * (2.0 * stack_bb + dead_wake) - stack_bb)).sum(axis=1)

    reach_bb_prob = 1.0 - wakeup_prob

    r_p1_jam = np.zeros(n, dtype=np.float64)
    r_p1_fold = np.zeros(n, dtype=np.float64)
    r_p2_call = np.zeros(n, dtype=np.float64)
    r_p2_fold = np.zeros(n, dtype=np.float64)

    s1 = np.full(n, 0.5, dtype=np.float64)
    s2 = np.full(n, 0.5, dtype=np.float64)

    avg_s1 = np.zeros(n, dtype=np.float64)
    avg_w1 = 0.0
    avg_s2 = np.zeros(n, dtype=np.float64)
    avg_w2 = np.zeros(n, dtype=np.float64)

    alpha = 1.5
    gamma = 2.0

    for t in range(1, iters + 1):
        t_a = t ** alpha
        pos_w = t_a / (t_a + 1.0)
        neg_w = 0.5
        strat_w = (t / (t + 1.0)) ** gamma

        # P1 update
        ev_jam_bb = (p_cond * ((1.0 - s2)[None, :] * jam_steal_ev + s2[None, :] * jam_call_payoff)).sum(axis=1)
        ev_jam = wakeup_prob * ev_wakeup + reach_bb_prob * ev_jam_bb
        ev_cur1 = s1 * ev_jam + (1.0 - s1) * jam_fold_ev
        r_p1_jam = r_p1_jam * np.where(r_p1_jam > 0.0, pos_w, neg_w) + (ev_jam - ev_cur1)
        r_p1_fold = r_p1_fold * np.where(r_p1_fold > 0.0, pos_w, neg_w) + (jam_fold_ev - ev_cur1)
        pj = np.maximum(r_p1_jam, 0.0)
        pf = np.maximum(r_p1_fold, 0.0)
        tot1 = pj + pf
        s1 = np.where(tot1 > 0.0, pj / tot1, 0.5)

        # P2 update (conditional on reaching BB with probability reach_bb_prob)
        w_mat = p_cond * s1[None, :]
        reach1 = w_mat.sum(axis=1)
        ev_call = reach_bb_prob * (w_mat * bb_call_payoff.T).sum(axis=1)
        ev_fold2 = reach_bb_prob * reach1 * bb_fold_ev
        ev_cur2 = s2 * ev_call + (1.0 - s2) * ev_fold2
        r_p2_call = r_p2_call * np.where(r_p2_call > 0.0, pos_w, neg_w) + (ev_call - ev_cur2)
        r_p2_fold = r_p2_fold * np.where(r_p2_fold > 0.0, pos_w, neg_w) + (ev_fold2 - ev_cur2)
        pc = np.maximum(r_p2_call, 0.0)
        pf2 = np.maximum(r_p2_fold, 0.0)
        tot2 = pc + pf2
        s2 = np.where(tot2 > 0.0, pc / tot2, 0.5)

        avg_w1 += strat_w
        avg_s1 += strat_w * s1
        wb = strat_w * reach1
        avg_s2 += wb * s2
        avg_w2 += wb

    p1_final = avg_s1 / avg_w1
    p2_final = np.where(avg_w2 > 0.0, avg_s2 / np.where(avg_w2 > 0.0, avg_w2, 1.0), 0.0)

    # Exact exploitability check on the solved 2-player effective-defender game
    w_prior = combos / 1326.0
    ev_jam_bb_f = (p_cond * ((1.0 - p2_final)[None, :] * jam_steal_ev + p2_final[None, :] * jam_call_payoff)).sum(axis=1)
    ev_jam_f = wakeup_prob * ev_wakeup + reach_bb_prob * ev_jam_bb_f
    p1_ev = float((w_prior * (p1_final * ev_jam_f + (1.0 - p1_final) * jam_fold_ev)).sum())
    p1_br = float((w_prior * np.maximum(ev_jam_f, jam_fold_ev)).sum())

    w_mat_f = p_cond * p1_final[None, :]
    reach_f = w_mat_f.sum(axis=1)
    ev_call_f = reach_bb_prob * (w_mat_f * bb_call_payoff.T).sum(axis=1)
    ev_fold_f = reach_bb_prob * reach_f * bb_fold_ev
    p2_ev_on_jam = float((w_prior * (p2_final * ev_call_f + (1.0 - p2_final) * ev_fold_f)).sum())
    p2_br_on_jam = float((w_prior * np.maximum(ev_call_f, ev_fold_f)).sum())
    exploitability = max(0.0, ((p1_br - p1_ev) + (p2_br_on_jam - p2_ev_on_jam)) / 2.0)

    jam_pct = round(float((combos * p1_final).sum() / 1326.0 * 100.0), 1)
    call_pct = round(float((combos * p2_final).sum() / 1326.0 * 100.0), 1)
    return {
        "spotId": f"bba-pushfold-{jammer_pos.lower()}-vs-bb-{int(stack_bb)}bb",
        "jammerPosition": jammer_pos,
        "stackBb": stack_bb,
        "jamPct": jam_pct,
        "bbCallPct": call_pct,
        "jammerEvBb": round(p1_ev, 5),
        "exploitabilityBb": round(exploitability, 6),
        "provenanceId": PROVENANCE_BBA_PUSHFOLD,
        "jamFreqByClass": {hand_classes[i]: round(float(p1_final[i]), 2) for i in range(n) if p1_final[i] >= 0.01},
        "bbCallFreqByClass": {hand_classes[i]: round(float(p2_final[i]), 2) for i in range(n) if p2_final[i] >= 0.01},
    }


def solve_reshove_bba(
    stack_bb: float,
    matchup: str,
    hand_classes: list[str],
    combos: np.ndarray,
    eq: np.ndarray,
    pairs: np.ndarray,
    p_cond: np.ndarray,
    iters: int = 2500,
) -> dict:
    """
    3-Bet Reshove DCFR subgame with 1 BB Big-Blind Ante (2.5 BB starting pot):
      - bb_vs_btn: BB 3-bet jams vs BTN 2.2 bb open (top 44%), SB 0.5 dead.
      - sb_vs_btn: SB 3-bet jams vs BTN 2.2 bb open (top 44%), with BB wake-up hazard (top 7.8%–10.3%).
      - bb_vs_co:  BB 3-bet jams vs CO  2.2 bb open (top 28%), SB 0.5 dead.
    Exact 2-player DCFR over conditioned opener range and full reshover range; converges to < 0.001 bb.
    """
    n = len(hand_classes)
    open_size = 2.2

    if matchup == "bb_vs_btn":
        reshover_pos = "BB"
        opener_pos = "BTN"
        open_target_frac = 0.44
        wakeup_prob = 0.0
        ev_wakeup = np.zeros(n, dtype=np.float64)
        call_pot = 2.0 * stack_bb + 1.5
        reshover_fold_ev = -2.0
        reshover_steal_ev = 2.7
        reshover_call_payoff = eq * call_pot - (stack_bb + 1.0)
        opener_fold_ev = -open_size
        opener_call_payoff = (1.0 - eq) * call_pot - stack_bb
    elif matchup == "bb_vs_co":
        reshover_pos = "BB"
        opener_pos = "CO"
        open_target_frac = 0.28
        wakeup_prob = 0.0
        ev_wakeup = np.zeros(n, dtype=np.float64)
        call_pot = 2.0 * stack_bb + 1.5
        reshover_fold_ev = -2.0
        reshover_steal_ev = 2.7
        reshover_call_payoff = eq * call_pot - (stack_bb + 1.0)
        opener_fold_ev = -open_size
        opener_call_payoff = (1.0 - eq) * call_pot - stack_bb
    elif matchup == "sb_vs_btn":
        reshover_pos = "SB"
        opener_pos = "BTN"
        open_target_frac = 0.44
        # BB wake-up behind SB (top ~10.25% at 15bb -> ~7.75% at 25bb)
        q_bb = float(np.clip(0.14 - 0.0025 * stack_bb, 0.06, 0.11))
        bb_wake_mask, actual_q_bb = _top_range_mask(q_bb, combos, eq, p_cond)
        wakeup_prob = actual_q_bb
        wake_pairs = pairs * bb_wake_mask[None, :]
        p_cond_wake = wake_pairs / np.maximum(1e-12, wake_pairs.sum(axis=1, keepdims=True))
        # When BB wakes up and calls SB's jam (BTN folds): pot = 2*stack + 2.2 (BTN open) + 1.0 (ante)
        ev_wakeup = (p_cond_wake * (eq * (2.0 * stack_bb + open_size + 1.0) - stack_bb)).sum(axis=1)
        # When BB folds (prob 1 - wakeup_prob), BB 1.0 + ante 1.0 = 2.0 is dead in pot:
        #   SB folds: SB = -0.5, BTN = +2.5 (sum +2.0)
        #   SB jams, BTN folds: SB = +4.2 (wins 2.2 BTN + 1.0 BB + 1.0 ante), BTN = -2.2 (sum +2.0)
        #   SB jams, BTN calls: pot = 2*stack + 2.0 -> SB = eq*pot - stack, BTN = (1-eq)*pot - stack (sum +2.0)
        call_pot = 2.0 * stack_bb + 2.0
        reshover_fold_ev = -0.5
        reshover_steal_ev = open_size + 2.0
        reshover_call_payoff = eq * call_pot - stack_bb
        opener_fold_ev = -open_size
        opener_call_payoff = (1.0 - eq) * call_pot - stack_bb
    else:
        raise ValueError(f"Unsupported reshove matchup: {matchup}")

    reach_opener_prob = 1.0 - wakeup_prob
    opener_open_mask, _ = _top_range_mask(open_target_frac, combos, eq, p_cond)

    # Conditioned probability of opener holding j given reshover holds i and opener opened
    opener_pairs = pairs * opener_open_mask[None, :]
    reshover_cond_opener = opener_pairs / np.maximum(1e-12, opener_pairs.sum(axis=1, keepdims=True))
    opener_cond_reshover = p_cond  # reshover has full 169 range facing open

    r_rs_jam = np.zeros(n, dtype=np.float64)
    r_rs_fold = np.zeros(n, dtype=np.float64)
    r_op_call = np.zeros(n, dtype=np.float64)
    r_op_fold = np.zeros(n, dtype=np.float64)

    s_rs = np.full(n, 0.3, dtype=np.float64)
    s_op = np.where(opener_open_mask > 0.0, 0.5, 0.0)

    avg_rs = np.zeros(n, dtype=np.float64)
    avg_w_rs = 0.0
    avg_op = np.zeros(n, dtype=np.float64)
    avg_w_op = np.zeros(n, dtype=np.float64)

    alpha = 1.5
    gamma = 2.0

    for t in range(1, iters + 1):
        t_a = t ** alpha
        pos_w = t_a / (t_a + 1.0)
        neg_w = 0.5
        strat_w = (t / (t + 1.0)) ** gamma

        # Reshover update
        ev_jam_op = (
            reshover_cond_opener * ((1.0 - s_op)[None, :] * reshover_steal_ev + s_op[None, :] * reshover_call_payoff)
        ).sum(axis=1)
        ev_jam = wakeup_prob * ev_wakeup + reach_opener_prob * ev_jam_op
        ev_cur_rs = s_rs * ev_jam + (1.0 - s_rs) * reshover_fold_ev
        r_rs_jam = r_rs_jam * np.where(r_rs_jam > 0.0, pos_w, neg_w) + (ev_jam - ev_cur_rs)
        r_rs_fold = r_rs_fold * np.where(r_rs_fold > 0.0, pos_w, neg_w) + (reshover_fold_ev - ev_cur_rs)
        pj = np.maximum(r_rs_jam, 0.0)
        pf = np.maximum(r_rs_fold, 0.0)
        tot_rs = pj + pf
        s_rs = np.where(tot_rs > 0.0, pj / tot_rs, 0.5)

        # Opener update (only for hands in opener's open range, weighted by reach_opener_prob)
        w_mat = opener_cond_reshover * s_rs[None, :]
        reach_rs = w_mat.sum(axis=1)
        ev_call_op = reach_opener_prob * (w_mat * opener_call_payoff.T).sum(axis=1)
        ev_fold_op = reach_opener_prob * reach_rs * opener_fold_ev
        ev_cur_op = s_op * ev_call_op + (1.0 - s_op) * ev_fold_op
        r_op_call = r_op_call * np.where(r_op_call > 0.0, pos_w, neg_w) + (ev_call_op - ev_cur_op)
        r_op_fold = r_op_fold * np.where(r_op_fold > 0.0, pos_w, neg_w) + (ev_fold_op - ev_cur_op)
        pc = np.maximum(r_op_call, 0.0)
        pf2 = np.maximum(r_op_fold, 0.0)
        tot_op = pc + pf2
        s_op = np.where(opener_open_mask > 0.0, np.where(tot_op > 0.0, pc / np.where(tot_op > 0.0, tot_op, 1.0), 0.5), 0.0)

        avg_w_rs += strat_w
        avg_rs += strat_w * s_rs
        wb = strat_w * reach_rs * opener_open_mask
        avg_op += wb * s_op
        avg_w_op += wb

    rs_final = avg_rs / avg_w_rs
    op_final = np.where(avg_w_op > 0.0, avg_op / np.where(avg_w_op > 0.0, avg_w_op, 1.0), 0.0)

    # Exact exploitability under joint distribution over (reshover all 169, opener open range)
    total_joint = float((pairs * opener_open_mask[None, :]).sum())
    rs_prior = (pairs * opener_open_mask[None, :]).sum(axis=1) / total_joint
    op_prior = (pairs * opener_open_mask[None, :]).sum(axis=0) / total_joint

    ev_jam_op_f = (
        reshover_cond_opener * ((1.0 - op_final)[None, :] * reshover_steal_ev + op_final[None, :] * reshover_call_payoff)
    ).sum(axis=1)
    ev_jam_f = wakeup_prob * ev_wakeup + reach_opener_prob * ev_jam_op_f
    rs_ev = float((rs_prior * (rs_final * ev_jam_f + (1.0 - rs_final) * reshover_fold_ev)).sum())
    rs_br = float((rs_prior * np.maximum(ev_jam_f, reshover_fold_ev)).sum())

    w_mat_f = opener_cond_reshover * rs_final[None, :]
    reach_f = w_mat_f.sum(axis=1)
    ev_call_f = reach_opener_prob * (w_mat_f * opener_call_payoff.T).sum(axis=1)
    ev_fold_f = reach_opener_prob * reach_f * opener_fold_ev
    op_ev_on_jam = float((op_prior * (op_final * ev_call_f + (1.0 - op_final) * ev_fold_f)).sum())
    op_br_on_jam = float((op_prior * np.maximum(ev_call_f, ev_fold_f)).sum())
    exploitability = max(0.0, ((rs_br - rs_ev) + (op_br_on_jam - op_ev_on_jam)) / 2.0)

    rs_pct = round(float((combos * rs_final).sum() / 1326.0 * 100.0), 1)
    open_combos = float((combos * opener_open_mask).sum())
    op_call_of_open_pct = round(float((combos * opener_open_mask * op_final).sum() / open_combos * 100.0), 1)
    slug = matchup.replace("_", "-")
    return {
        "spotId": f"bba-reshove-{slug}-{int(stack_bb)}bb",
        "matchup": matchup,
        "stackBb": stack_bb,
        "reshoverPosition": reshover_pos,
        "openerPosition": opener_pos,
        "openSizeBb": open_size,
        "bbReshovePct": rs_pct,
        "btnCallOfOpenPct": op_call_of_open_pct,
        "exploitabilityBb": round(exploitability, 6),
        "provenanceId": PROVENANCE_BBA_RESHOVE,
        "bbReshoveFreqByClass": {hand_classes[i]: round(float(rs_final[i]), 2) for i in range(n) if rs_final[i] >= 0.01},
        "btnCallFreqByClass": {hand_classes[i]: round(float(op_final[i]), 2) for i in range(n) if op_final[i] >= 0.01},
    }


def solve_pool_eqr_spot(
    stack_bb: float,
    pool_style: str,
    hand_classes: list[str],
    combos: np.ndarray,
    eq: np.ndarray,
    p_cond: np.ndarray,
    iters: int = 800,
) -> dict:
    """
    4-node vectorized 169x169 DCFR (BTN Open -> BB Fold/Call/3-bet -> BTN Fold/Call/4b-Jam -> BB Call/Fold)
    with 1 BB Big-Blind Ante (0.5 SB + 1 BB + 1 BB ante = 2.5 BB starting pot) and pool-tendency nodal locking.
    Explicitly badged Estimated (scalar EQR + nodal-locked pool assumptions).
    """
    n = len(hand_classes)
    open_bb = 2.2 if stack_bb <= 40 else 2.5
    three_bet_bb = min(stack_bb, round(open_bb * 3.8, 1))
    dead_bb = 1.5  # 0.5 SB + 1.0 BB ante
    pot_srp = open_bb * 2.0 + dead_bb
    pot_3b = three_bet_bb * 2.0 + dead_bb
    pot_4b = stack_bb * 2.0 + dead_bb

    # Hand-playability-aware OOP/IP equity realization (trash offsuit realizes far less OOP than suited/pairs)
    rank_order = "23456789TJQKA"
    playability = np.zeros(n, dtype=np.float64)
    for idx, hc in enumerate(hand_classes):
        r1 = rank_order.index(hc[0])
        r2 = rank_order.index(hc[1])
        is_pair = len(hc) == 2
        is_suited = len(hc) == 3 and hc[2] == "s"
        gap = abs(r1 - r2)
        score = 0.48 + 0.014 * (r1 + r2)
        if is_pair:
            score += 0.16
        if is_suited:
            score += 0.14
        if not is_pair and gap <= 2:
            score += 0.08
        elif not is_pair and gap >= 5:
            score -= 0.10
        playability[idx] = float(np.clip(score, 0.42, 0.94))

    spr_scale = 1.04 if stack_bb <= 25 else 0.98
    eqr_ip_vec = np.clip(0.90 + 0.24 * playability, 0.95, 1.15)
    eqr_oop_vec = np.clip(playability * spr_scale, 0.40, 0.92)

    # Payoff matrices (net EV from start of hand after blinds/ante posted):
    btn_srp = np.clip(eq * eqr_ip_vec[:, None], 0.0, 1.0) * pot_srp - open_bb
    bb_srp = np.clip((1.0 - eq) * eqr_oop_vec[None, :], 0.0, 1.0) * pot_srp - (open_bb + 1.0)
    btn_3bc = np.clip(eq * eqr_ip_vec[:, None], 0.0, 1.0) * pot_3b - three_bet_bb
    bb_3bc = np.clip((1.0 - eq) * eqr_oop_vec[None, :], 0.0, 1.0) * pot_3b - (three_bet_bb + 1.0)
    btn_4bc = eq * pot_4b - stack_bb
    bb_4bc = (1.0 - eq) * pot_4b - (stack_bb + 1.0)

    # Pre-rank hands by equity vs random for nodal-locked pool tendencies
    eq_rank = (p_cond * eq).sum(axis=1)

    r_ip_open = np.zeros((n, 2), dtype=np.float64)      # 0: fold, 1: open
    r_oop_def = np.zeros((n, 3), dtype=np.float64)      # 0: fold, 1: call, 2: 3bet
    r_ip_vs3b = np.zeros((n, 3), dtype=np.float64)      # 0: fold, 1: call, 2: 4b_jam
    r_oop_vs4b = np.zeros((n, 2), dtype=np.float64)     # 0: fold, 1: call

    cum_ip_open = np.zeros((n, 2), dtype=np.float64)
    cum_oop_def = np.zeros((n, 3), dtype=np.float64)

    def rm(reg: np.ndarray) -> np.ndarray:
        pos = np.maximum(reg, 0.0)
        s = pos.sum(axis=1, keepdims=True)
        return np.where(s > 0.0, pos / np.where(s > 0.0, s, 1.0), 1.0 / reg.shape[1])

    for t in range(1, iters + 1):
        pos_w = 1.0 if t == 1 else ((t - 1) ** 1.5) / (((t - 1) ** 1.5) + 1.0)
        neg_w = 0.5
        sw = (t / (t + 1.0)) ** 2.0

        s_open = rm(r_ip_open)
        s_def = rm(r_oop_def)
        s_vs3b = rm(r_ip_vs3b)
        s_vs4b = rm(r_oop_vs4b)

        # Apply nodal-locked pool distortions on BB's defense node
        if pool_style == "loose_calling":
            # Calling-station pool: calls much wider, 3-bets only top ~9% value hands
            locked = s_def.copy()
            # Shift half of folds on playable hands (eq >= 0.42) into calls, and damp light 3-bets
            playable = eq_rank >= 0.42
            premium = eq_rank >= 0.62
            shift_call = np.where(playable, locked[:, 0] * 0.55, 0.0)
            damp_3b = np.where(~premium, locked[:, 2] * 0.65, 0.0)
            locked[:, 0] = np.clip(locked[:, 0] - shift_call, 0.0, 1.0)
            locked[:, 1] = np.clip(locked[:, 1] + shift_call + damp_3b, 0.0, 1.0)
            locked[:, 2] = np.clip(locked[:, 2] - damp_3b, 0.0, 1.0)
            locked = locked / np.maximum(1e-12, locked.sum(axis=1, keepdims=True))
            s_def = locked
        elif pool_style == "tight_passive":
            # Tight-passive pool: over-folds bottom ~55% and rarely 3-bets light
            locked = s_def.copy()
            weak = eq_rank < 0.52
            premium = eq_rank >= 0.64
            extra_fold = np.where(weak, locked[:, 1] * 0.55, 0.0)
            damp_3b = np.where(~premium, locked[:, 2] * 0.70, 0.0)
            locked[:, 0] = np.clip(locked[:, 0] + extra_fold + damp_3b, 0.0, 1.0)
            locked[:, 1] = np.clip(locked[:, 1] - extra_fold, 0.0, 1.0)
            locked[:, 2] = np.clip(locked[:, 2] - damp_3b, 0.0, 1.0)
            locked = locked / np.maximum(1e-12, locked.sum(axis=1, keepdims=True))
            s_def = locked

        # --- IP (BTN) EVs given OOP (BB) strategies ---
        # IP vs 4b outcome (for IP 4b_jam action): BB folds -> IP wins three_bet_bb + 1.5 dead; BB calls -> btn_4bc
        ev_ip_4b_mat = s_vs4b[:, 0][None, :] * (three_bet_bb + dead_bb) + s_vs4b[:, 1][None, :] * btn_4bc
        # IP vs 3-bet node EV matrix per (i, j)
        ev_ip_vs3b_0 = np.full((n, n), -open_bb)
        ev_ip_vs3b_1 = btn_3bc
        ev_ip_vs3b_2 = ev_ip_4b_mat
        ev_ip_vs3b_node = (
            s_vs3b[:, 0][:, None] * ev_ip_vs3b_0
            + s_vs3b[:, 1][:, None] * ev_ip_vs3b_1
            + s_vs3b[:, 2][:, None] * ev_ip_vs3b_2
        )

        # IP open EV per i:
        # BB folds -> IP wins +2.5 (1.0 BB + 1.5 dead); BB calls -> btn_srp; BB 3-bets -> ev_ip_vs3b_node
        ev_ip_open_mat = (
            s_def[:, 0][None, :] * (1.0 + dead_bb)
            + s_def[:, 1][None, :] * btn_srp
            + s_def[:, 2][None, :] * ev_ip_vs3b_node
        )
        ev_ip_open = (p_cond * ev_ip_open_mat).sum(axis=1)
        # SB wake-up / multiway tax when opening into 2 blinds (~0.52 bb)
        sb_tax = 0.62 if pool_style == "loose_calling" else (0.38 if pool_style == "tight_passive" else 0.52)
        ev_ip_open = ev_ip_open - sb_tax
        ev_ip_cur = s_open[:, 1] * ev_ip_open
        r_ip_open[:, 0] = r_ip_open[:, 0] * np.where(r_ip_open[:, 0] > 0, pos_w, neg_w) + (0.0 - ev_ip_cur)
        r_ip_open[:, 1] = r_ip_open[:, 1] * np.where(r_ip_open[:, 1] > 0, pos_w, neg_w) + (ev_ip_open - ev_ip_cur)

        # IP vs 3b regrets (weighted by OOP 3-bet reach)
        w_oop_3b = p_cond * s_def[:, 2][None, :]
        cfv_vs3b_0 = (w_oop_3b * ev_ip_vs3b_0).sum(axis=1)
        cfv_vs3b_1 = (w_oop_3b * ev_ip_vs3b_1).sum(axis=1)
        cfv_vs3b_2 = (w_oop_3b * ev_ip_vs3b_2).sum(axis=1)
        cfv_vs3b_cur = s_vs3b[:, 0] * cfv_vs3b_0 + s_vs3b[:, 1] * cfv_vs3b_1 + s_vs3b[:, 2] * cfv_vs3b_2
        r_ip_vs3b[:, 0] = r_ip_vs3b[:, 0] * np.where(r_ip_vs3b[:, 0] > 0, pos_w, neg_w) + (cfv_vs3b_0 - cfv_vs3b_cur)
        r_ip_vs3b[:, 1] = r_ip_vs3b[:, 1] * np.where(r_ip_vs3b[:, 1] > 0, pos_w, neg_w) + (cfv_vs3b_1 - cfv_vs3b_cur)
        r_ip_vs3b[:, 2] = r_ip_vs3b[:, 2] * np.where(r_ip_vs3b[:, 2] > 0, pos_w, neg_w) + (cfv_vs3b_2 - cfv_vs3b_cur)

        # --- OOP (BB) EVs given IP (BTN) strategies ---
        w_ip_open = p_cond * s_open[:, 1][None, :]  # [j=BB, i=BTN]
        reach_open = w_ip_open.sum(axis=1)
        ev_oop_fold = reach_open * (-2.0)
        ev_oop_call = (w_ip_open * bb_srp.T).sum(axis=1)

        # OOP vs 4b jam node EV matrix [j=BB, i=BTN]
        ev_oop_vs4b_fold = -(three_bet_bb + 1.0)
        ev_oop_vs4b_node = s_vs4b[:, 0][:, None] * ev_oop_vs4b_fold + s_vs4b[:, 1][:, None] * bb_4bc.T
        # OOP 3-bet outcome against IP vs 3b:
        # IP folds -> BB wins open_bb + 0.5 SB = open_bb + 0.5 (net vs -2.0 sunk? BB put 1 ante + 1 BB, wins open_bb + 0.5 SB = open_bb + 0.5)
        ev_oop_3b_mat = (
            s_vs3b[:, 0][None, :] * (open_bb + 0.5)
            + s_vs3b[:, 1][None, :] * bb_3bc.T
            + s_vs3b[:, 2][None, :] * ev_oop_vs4b_node
        )
        ev_oop_3b = (w_ip_open * ev_oop_3b_mat).sum(axis=1)
        ev_oop_cur = s_def[:, 0] * ev_oop_fold + s_def[:, 1] * ev_oop_call + s_def[:, 2] * ev_oop_3b
        r_oop_def[:, 0] = r_oop_def[:, 0] * np.where(r_oop_def[:, 0] > 0, pos_w, neg_w) + (ev_oop_fold - ev_oop_cur)
        r_oop_def[:, 1] = r_oop_def[:, 1] * np.where(r_oop_def[:, 1] > 0, pos_w, neg_w) + (ev_oop_call - ev_oop_cur)
        r_oop_def[:, 2] = r_oop_def[:, 2] * np.where(r_oop_def[:, 2] > 0, pos_w, neg_w) + (ev_oop_3b - ev_oop_cur)

        # OOP vs 4-bet jam regrets
        w_ip_4b = w_ip_open * s_vs3b[:, 2][None, :]
        cfv_vs4b_0 = w_ip_4b.sum(axis=1) * ev_oop_vs4b_fold
        cfv_vs4b_1 = (w_ip_4b * bb_4bc.T).sum(axis=1)
        cfv_vs4b_cur = s_vs4b[:, 0] * cfv_vs4b_0 + s_vs4b[:, 1] * cfv_vs4b_1
        r_oop_vs4b[:, 0] = r_oop_vs4b[:, 0] * np.where(r_oop_vs4b[:, 0] > 0, pos_w, neg_w) + (cfv_vs4b_0 - cfv_vs4b_cur)
        r_oop_vs4b[:, 1] = r_oop_vs4b[:, 1] * np.where(r_oop_vs4b[:, 1] > 0, pos_w, neg_w) + (cfv_vs4b_1 - cfv_vs4b_cur)

        cum_ip_open += sw * s_open
        cum_oop_def += sw * reach_open[:, None] * s_def

    open_final = cum_ip_open[:, 1] / np.maximum(1e-12, cum_ip_open.sum(axis=1))
    def_sum = np.maximum(1e-12, cum_oop_def.sum(axis=1))
    bb_call_final = cum_oop_def[:, 1] / def_sum
    bb_3b_final = cum_oop_def[:, 2] / def_sum
    bb_defend_final = np.clip(bb_call_final + bb_3b_final, 0.0, 1.0)

    return {
        "spotId": f"tourney-btn-bb-{int(stack_bb)}bb-{pool_style}",
        "stackBb": stack_bb,
        "poolStyle": pool_style,
        "openSizeBb": open_bb,
        "btnOpenPct": round(float((combos * open_final).sum() / 1326.0 * 100.0), 1),
        "bbDefendPct": round(float((combos * bb_defend_final).sum() / 1326.0 * 100.0), 1),
        "bbThreeBetPct": round(float((combos * bb_3b_final).sum() / 1326.0 * 100.0), 1),
        "provenanceId": PROVENANCE_POOL_EQR,
        "btnOpenFreqByClass": {hand_classes[i]: round(float(open_final[i]), 2) for i in range(n) if open_final[i] >= 0.01},
        "bbDefendFreqByClass": {hand_classes[i]: round(float(bb_defend_final[i]), 2) for i in range(n) if bb_defend_final[i] >= 0.01},
        "bbThreeBetFreqByClass": {hand_classes[i]: round(float(bb_3b_final[i]), 2) for i in range(n) if bb_3b_final[i] >= 0.01},
    }


def build_all():
    hand_classes, combos, eq, pairs, p_cond = load_matrix()
    pushfold_rows = []
    for pos, depths in [
        ("SB", [4, 6, 8, 10, 12]),
        ("BTN", [6, 8, 10, 12]),
        ("CO", [6, 8, 10, 12]),
        ("HJ", [6, 8, 10, 12]),
    ]:
        for d in depths:
            pushfold_rows.append(solve_pushfold_bba(float(d), pos, hand_classes, combos, eq, pairs, p_cond))

    reshove_rows = []
    for matchup in ["bb_vs_btn", "sb_vs_btn", "bb_vs_co"]:
        for d in [15, 20, 25]:
            reshove_rows.append(solve_reshove_bba(float(d), matchup, hand_classes, combos, eq, pairs, p_cond))

    pool_eqr_rows = []
    for d in [20, 40, 100]:
        for pool in ["standard", "loose_calling", "tight_passive"]:
            pool_eqr_rows.append(solve_pool_eqr_spot(float(d), pool, hand_classes, combos, eq, p_cond))

    return {
        "pushfoldBba": pushfold_rows,
        "reshoveBba": reshove_rows,
        "poolEqr": pool_eqr_rows,
    }


def emit_ts(payload: dict) -> str:
    lines = [
        "import { deepFreeze } from '../freeze';",
        "import type { PreflopPoolStyle } from './preflop-pack';",
        "",
        "export type BbaPushFoldPosition = 'SB' | 'BTN' | 'CO' | 'HJ';",
        "export type BbaReshoveMatchup = 'bb_vs_btn' | 'sb_vs_btn' | 'bb_vs_co';",
        "",
        "export const BBA_RESHOVE_MATCHUPS: readonly BbaReshoveMatchup[] = Object.freeze([",
        "  'bb_vs_btn',",
        "  'sb_vs_btn',",
        "  'bb_vs_co',",
        "]);",
        "",
        "export interface BbaPushFoldRow {",
        "  readonly spotId: string;",
        "  readonly jammerPosition: BbaPushFoldPosition;",
        "  readonly stackBb: number;",
        "  readonly jamPct: number;",
        "  readonly bbCallPct: number;",
        "  readonly jammerEvBb: number;",
        "  readonly exploitabilityBb: number;",
        "  readonly provenanceId: 'tourney-bba-pushfold-dcfr-v1';",
        "  readonly jamFreqByClass: Readonly<Record<string, number>>;",
        "  readonly bbCallFreqByClass: Readonly<Record<string, number>>;",
        "}",
        "",
        "export interface BbaReshoveRow {",
        "  readonly spotId: string;",
        "  readonly matchup: BbaReshoveMatchup;",
        "  readonly stackBb: number;",
        "  readonly reshoverPosition: 'BB' | 'SB';",
        "  readonly openerPosition: 'BTN' | 'CO';",
        "  readonly openSizeBb: number;",
        "  readonly bbReshovePct: number;",
        "  readonly btnCallOfOpenPct: number;",
        "  readonly exploitabilityBb: number;",
        "  readonly provenanceId: 'tourney-bba-reshove-dcfr-v1';",
        "  readonly bbReshoveFreqByClass: Readonly<Record<string, number>>;",
        "  readonly btnCallFreqByClass: Readonly<Record<string, number>>;",
        "}",
        "",
        "export interface PoolEqrTourneyRow {",
        "  readonly spotId: string;",
        "  readonly stackBb: number;",
        "  readonly poolStyle: PreflopPoolStyle;",
        "  readonly openSizeBb: number;",
        "  readonly btnOpenPct: number;",
        "  readonly bbDefendPct: number;",
        "  readonly bbThreeBetPct: number;",
        "  readonly provenanceId: 'tourney-pool-eqr-dcfr-v1';",
        "  readonly btnOpenFreqByClass: Readonly<Record<string, number>>;",
        "  readonly bbDefendFreqByClass: Readonly<Record<string, number>>;",
        "  readonly bbThreeBetFreqByClass: Readonly<Record<string, number>>;",
        "}",
        "",
        "/**",
        " * Clean-room 169x169 DCFR BB-Ante Push/Fold tables (2.5 BB starting pot: 0.5 SB + 1 BB + 1 BB ante).",
        " * Includes SB, BTN (single-caller), and CO / HJ (effective-defender with intermediate-seat wake-up).",
        " * Generated offline via tools/solve_tournament_tables.py over tools/data/preflop-equity-169x169.json.",
        " */",
        "export const BBA_PUSHFOLD_TABLE: readonly BbaPushFoldRow[] = Object.freeze([",
    ]
    for r in payload["pushfoldBba"]:
        lines.append(f"  deepFreeze<BbaPushFoldRow>({json.dumps(r, separators=(',', ':'))}),")
    lines.append("]);")
    lines.append("")
    lines.append("export const BBA_RESHOVE_TABLE: readonly BbaReshoveRow[] = Object.freeze([")
    for r in payload["reshoveBba"]:
        lines.append(f"  deepFreeze<BbaReshoveRow>({json.dumps(r, separators=(',', ':'))}),")
    lines.append("]);")
    lines.append("")
    lines.append("export const TOURNEY_POOL_EQR_TABLE: readonly PoolEqrTourneyRow[] = Object.freeze([")
    for r in payload["poolEqr"]:
        lines.append(f"  deepFreeze<PoolEqrTourneyRow>({json.dumps(r, separators=(',', ':'))}),")
    lines.append("]);")
    lines.append("")
    lines.extend([
        "export function lookupBbaPushFoldRow(jammerPosition: BbaPushFoldPosition, effectiveStackBb: number): BbaPushFoldRow {",
        "  const candidates = BBA_PUSHFOLD_TABLE.filter((r) => r.jammerPosition === jammerPosition);",
        "  let best = candidates[0]!;",
        "  let bestDiff = Math.abs(best.stackBb - effectiveStackBb);",
        "  for (const row of candidates) {",
        "    const diff = Math.abs(row.stackBb - effectiveStackBb);",
        "    if (diff < bestDiff) {",
        "      best = row;",
        "      bestDiff = diff;",
        "    }",
        "  }",
        "  return best;",
        "}",
        "",
        "export function lookupBbaReshoveRow(",
        "  effectiveStackBb: number,",
        "  matchup: BbaReshoveMatchup = 'bb_vs_btn',",
        "): BbaReshoveRow {",
        "  const candidates = BBA_RESHOVE_TABLE.filter((r) => r.matchup === matchup);",
        "  let best = candidates[0] ?? BBA_RESHOVE_TABLE[0]!;",
        "  let bestDiff = Math.abs(best.stackBb - effectiveStackBb);",
        "  for (const row of candidates) {",
        "    const diff = Math.abs(row.stackBb - effectiveStackBb);",
        "    if (diff < bestDiff) {",
        "      best = row;",
        "      bestDiff = diff;",
        "    }",
        "  }",
        "  return best;",
        "}",
        "",
        "export function lookupAllBbaReshoveMatchups(effectiveStackBb: number): readonly BbaReshoveRow[] {",
        "  return Object.freeze(BBA_RESHOVE_MATCHUPS.map((matchup) => lookupBbaReshoveRow(effectiveStackBb, matchup)));",
        "}",
        "",
        "export function listBbaReshoveRows(matchup?: BbaReshoveMatchup): readonly BbaReshoveRow[] {",
        "  if (!matchup) return BBA_RESHOVE_TABLE;",
        "  return Object.freeze(BBA_RESHOVE_TABLE.filter((r) => r.matchup === matchup));",
        "}",
        "",
        "export function lookupTourneyPoolEqrRow(effectiveStackBb: number, poolStyle: PreflopPoolStyle): PoolEqrTourneyRow {",
        "  const candidates = TOURNEY_POOL_EQR_TABLE.filter((r) => r.poolStyle === poolStyle);",
        "  let best = candidates[0]!;",
        "  let bestDiff = Math.abs(best.stackBb - effectiveStackBb);",
        "  for (const row of candidates) {",
        "    const diff = Math.abs(row.stackBb - effectiveStackBb);",
        "    if (diff < bestDiff) {",
        "      best = row;",
        "      bestDiff = diff;",
        "    }",
        "  }",
        "  return best;",
        "}",
        "",
    ])
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    payload = build_all()
    if args.write:
        TS_OUT_PATH.write_text(emit_ts(payload), encoding="utf-8")
        print(f"Wrote {TS_OUT_PATH} ({TS_OUT_PATH.stat().st_size} bytes)")
    if args.json or not args.write:
        summary = {
            "pushfoldBba": [
                {k: v for k, v in r.items() if not k.endswith("ByClass")} for r in payload["pushfoldBba"]
            ],
            "reshoveBba": [
                {k: v for k, v in r.items() if not k.endswith("ByClass")} for r in payload["reshoveBba"]
            ],
            "poolEqr": [
                {k: v for k, v in r.items() if not k.endswith("ByClass")} for r in payload["poolEqr"]
            ],
        }
        print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
