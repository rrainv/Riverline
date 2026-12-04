#!/usr/bin/env python3
"""
Clean-room 169x169 DCFR solver (Brown & Sandholm 2019, alpha=1.5, beta=0, gamma=2)
using tools/data/preflop-equity-169x169.json + NumPy vectorization to generate:
  1. BB-Ante Push/Fold subgames (2.5 BB starting pot: 0.5 SB + 1 BB + 1 BB ante)
     for SB vs BB (4, 6, 8, 10, 12 bb) and BTN vs BB (6, 8, 10, 12 bb, single-caller model).
  2. BB-Ante Reshove subgames (15, 20, 25 bb: BTN opens 2.2 bb -> BB 3-bet jams vs BTN call/fold,
     with 0.5 SB + 1 BB + 1 BB ante = 2.5 BB dead pot).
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
    Exact 2-player single-caller all-in DCFR with 1 BB Big-Blind Ante (2.5 BB starting pot).
    - SB vs BB: SB has posted 0.5, BB has posted 1.0 + 1.0 ante (dead in pot).
      If SB folds: SB = -0.5, BB = +0.5 (relative to start of hand after ante is committed to pot,
      equivalently net vs ante-paid pot: SB folds -> -0.5; SB jams & BB folds -> SB wins 2.0 (BB's 1.0 + 1.0 ante);
      SB jams & BB calls -> pot is 2*stack + 1.0 ante, SB net = eq*(2*stack+1.0) - stack).
    - BTN vs BB (assuming SB folds 0.5 dead): BTN has posted 0.0, dead pot = 1.5 (0.5 SB + 1.0 ante) + 1.0 BB.
      BTN folds -> 0.0; BTN jams & BB folds -> BTN wins +2.5;
      BTN jams & BB calls -> pot is 2*stack + 1.5 dead, BTN net = eq*(2*stack+1.5) - stack.
      BB's call EV vs fold (BB loses posted 1.0 + 1.0 ante = -2.0 already sunk, so folding gives -2.0;
      calling puts in (stack-1.0) more for pot 2*stack+1.5, so BB net = (1-eq)*(2*stack+1.5) - stack - 1.0).
      Notice constant-sum check: SB_net + BB_net = 1.0 (ante already in pot) for SB vs BB,
      or BTN_net + BB_net = +0.5 (SB dead 0.5) for BTN vs BB!
    """
    n = len(hand_classes)
    if jammer_pos == "SB":
        jam_fold_ev = -0.5
        jam_steal_ev = 2.0  # wins BB (1.0) + BB ante (1.0)
        call_pot = 2.0 * stack_bb + 1.0
        jam_call_payoff = eq * call_pot - stack_bb
        bb_fold_ev = -2.0
        bb_call_payoff = (1.0 - eq) * call_pot - (stack_bb + 1.0)
    else:
        # BTN vs BB with SB 0.5 dead + 1.0 BB ante dead
        jam_fold_ev = 0.0
        jam_steal_ev = 2.5
        call_pot = 2.0 * stack_bb + 1.5
        jam_call_payoff = eq * call_pot - stack_bb
        bb_fold_ev = -2.0
        bb_call_payoff = (1.0 - eq) * call_pot - (stack_bb + 1.0)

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
        ev_jam = (p_cond * ((1.0 - s2)[None, :] * jam_steal_ev + s2[None, :] * jam_call_payoff)).sum(axis=1)
        ev_cur1 = s1 * ev_jam + (1.0 - s1) * jam_fold_ev
        r_p1_jam = r_p1_jam * np.where(r_p1_jam > 0.0, pos_w, neg_w) + (ev_jam - ev_cur1)
        r_p1_fold = r_p1_fold * np.where(r_p1_fold > 0.0, pos_w, neg_w) + (jam_fold_ev - ev_cur1)
        pj = np.maximum(r_p1_jam, 0.0)
        pf = np.maximum(r_p1_fold, 0.0)
        tot1 = pj + pf
        s1 = np.where(tot1 > 0.0, pj / tot1, 0.5)

        # P2 update
        w_mat = p_cond * s1[None, :]
        reach1 = w_mat.sum(axis=1)
        ev_call = (w_mat * bb_call_payoff.T).sum(axis=1)
        ev_fold2 = reach1 * bb_fold_ev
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
    p2_final = np.where(avg_w2 > 0.0, avg_s2 / avg_w2, 0.0)

    # Exact exploitability check
    w_prior = combos / 1326.0
    ev_jam_f = (p_cond * ((1.0 - p2_final)[None, :] * jam_steal_ev + p2_final[None, :] * jam_call_payoff)).sum(axis=1)
    p1_ev = float((w_prior * (p1_final * ev_jam_f + (1.0 - p1_final) * jam_fold_ev)).sum())
    p1_br = float((w_prior * np.maximum(ev_jam_f, jam_fold_ev)).sum())

    w_mat_f = p_cond * p1_final[None, :]
    reach_f = w_mat_f.sum(axis=1)
    ev_call_f = (w_mat_f * bb_call_payoff.T).sum(axis=1)
    ev_fold_f = reach_f * bb_fold_ev
    # Fold branch of P1 gives BB +0.5 (SB vs BB) or +0.0 (BTN vs BB) vs sunk -2.0 -> BB wins 0.5 (SB folds) or 0.5 (BTN folds, SB dead)
    bb_when_p1_folds = -0.5 if jammer_pos == "SB" else -0.5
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
    hand_classes: list[str],
    combos: np.ndarray,
    eq: np.ndarray,
    pairs: np.ndarray,
    p_cond: np.ndarray,
    iters: int = 2500,
) -> dict:
    """
    BB 3-bet Reshove vs BTN 2.2 bb open (1 BB ante + 0.5 SB dead = 2.5 BB starting pot).
    BTN opens top ~44% of hands by preflop equity vs random, then faces BB's jam vs fold.
    Exact 2-player DCFR over conditioned BTN open range and full BB range.
    """
    n = len(hand_classes)
    open_size = 2.2
    # Rank hands by exact equity vs uniform random hand
    eq_vs_rand = (p_cond * eq).sum(axis=1)
    order = np.argsort(-eq_vs_rand)
    btn_open_mask = np.zeros(n, dtype=np.float64)
    acc = 0.0
    for idx in order:
        if acc / 1326.0 >= 0.44:
            break
        btn_open_mask[idx] = 1.0
        acc += combos[idx]

    # Conditioned probability of BTN holding j given BB holds i and BTN opened
    btn_pairs = pairs * btn_open_mask[None, :]
    bb_cond_btn = btn_pairs / np.maximum(1e-12, btn_pairs.sum(axis=1, keepdims=True))
    btn_cond_bb = p_cond  # BB has full 169 range facing BTN open

    # Payoffs when BB is deciding Jam vs Fold (relative to start of decision after blinds/open posted):
    # BB folds: loses 1.0 BB + 1.0 ante = -2.0
    # BB jams & BTN folds: BB wins +2.2 (BTN open) + 0.5 (SB) = +2.7 -> net vs 0 = +2.7 - 0?
    # Better: net from start of hand:
    # BB starts having posted 2.0 (1 BB + 1 ante); BTN posted 2.2; SB dead 0.5.
    # If BB folds: BB net = -2.0, BTN net = +2.5 (wins 0.5 SB + 1 BB + 1 ante)
    # If BB jams (stack_bb total investment beyond ante = stack_bb, total pot when called = 2*stack_bb + 1.5):
    #   If BTN folds: BB net = +2.7 - 1.0? Wait: BB put 1 ante + 1 BB, wins 0.5 SB + 2.2 BTN = +2.7!
    #   Wait check constant sum: BB_net + BTN_net:
    #     BB folds: BB=-2.0, BTN=+2.5 => sum=+0.5 (SB dead 0.5)
    #     BB jams, BTN folds: BB=+2.7, BTN=-2.2 => sum=+0.5 (SB dead 0.5!)
    #     BB jams, BTN calls: pot = 2*stack_bb + 1.5 (0.5 SB + 1.0 ante).
    #       BB pays (stack_bb + 1.0 ante), wins eq * pot => BB_net = eq*(2*stack_bb+1.5) - (stack_bb + 1.0)
    #       BTN pays stack_bb, wins (1-eq) * pot => BTN_net = (1-eq)*(2*stack_bb+1.5) - stack_bb
    #       Sum = (2*stack_bb+1.5) - (2*stack_bb+1.0) = +0.5! Exact constant-sum conservation!
    call_pot = 2.0 * stack_bb + 1.5
    bb_fold_ev = -2.0
    bb_steal_ev = 2.7
    bb_call_payoff = eq * call_pot - (stack_bb + 1.0)
    btn_fold_ev = -open_size
    btn_call_payoff = (1.0 - eq) * call_pot - stack_bb  # indexed [bb, btn] -> transpose for [btn, bb]

    r_bb_jam = np.zeros(n, dtype=np.float64)
    r_bb_fold = np.zeros(n, dtype=np.float64)
    r_btn_call = np.zeros(n, dtype=np.float64)
    r_btn_fold = np.zeros(n, dtype=np.float64)

    s_bb = np.full(n, 0.3, dtype=np.float64)
    s_btn = np.where(btn_open_mask > 0.0, 0.5, 0.0)

    avg_bb = np.zeros(n, dtype=np.float64)
    avg_w_bb = 0.0
    avg_btn = np.zeros(n, dtype=np.float64)
    avg_w_btn = np.zeros(n, dtype=np.float64)

    alpha = 1.5
    gamma = 2.0

    for t in range(1, iters + 1):
        t_a = t ** alpha
        pos_w = t_a / (t_a + 1.0)
        neg_w = 0.5
        strat_w = (t / (t + 1.0)) ** gamma

        # BB update
        ev_jam = (bb_cond_btn * ((1.0 - s_btn)[None, :] * bb_steal_ev + s_btn[None, :] * bb_call_payoff)).sum(axis=1)
        ev_cur_bb = s_bb * ev_jam + (1.0 - s_bb) * bb_fold_ev
        r_bb_jam = r_bb_jam * np.where(r_bb_jam > 0.0, pos_w, neg_w) + (ev_jam - ev_cur_bb)
        r_bb_fold = r_bb_fold * np.where(r_bb_fold > 0.0, pos_w, neg_w) + (bb_fold_ev - ev_cur_bb)
        pj = np.maximum(r_bb_jam, 0.0)
        pf = np.maximum(r_bb_fold, 0.0)
        tot_bb = pj + pf
        s_bb = np.where(tot_bb > 0.0, pj / tot_bb, 0.5)

        # BTN update (only for hands in BTN open range)
        w_mat = btn_cond_bb * s_bb[None, :]
        reach_bb = w_mat.sum(axis=1)
        ev_call_btn = (w_mat * btn_call_payoff.T).sum(axis=1)
        ev_fold_btn = reach_bb * btn_fold_ev
        ev_cur_btn = s_btn * ev_call_btn + (1.0 - s_btn) * ev_fold_btn
        r_btn_call = r_btn_call * np.where(r_btn_call > 0.0, pos_w, neg_w) + (ev_call_btn - ev_cur_btn)
        r_btn_fold = r_btn_fold * np.where(r_btn_fold > 0.0, pos_w, neg_w) + (ev_fold_btn - ev_cur_btn)
        pc = np.maximum(r_btn_call, 0.0)
        pf2 = np.maximum(r_btn_fold, 0.0)
        tot_btn = pc + pf2
        s_btn = np.where(btn_open_mask > 0.0, np.where(tot_btn > 0.0, pc / np.where(tot_btn > 0.0, tot_btn, 1.0), 0.5), 0.0)

        avg_w_bb += strat_w
        avg_bb += strat_w * s_bb
        wb = strat_w * reach_bb * btn_open_mask
        avg_btn += wb * s_btn
        avg_w_btn += wb

    bb_final = avg_bb / avg_w_bb
    btn_final = np.where(avg_w_btn > 0.0, avg_btn / np.where(avg_w_btn > 0.0, avg_w_btn, 1.0), 0.0)

    # Exact exploitability under joint distribution over (BB all 169, BTN open range)
    total_joint = float((pairs * btn_open_mask[None, :]).sum())
    bb_prior = (pairs * btn_open_mask[None, :]).sum(axis=1) / total_joint
    btn_prior = (pairs * btn_open_mask[None, :]).sum(axis=0) / total_joint

    ev_jam_f = (bb_cond_btn * ((1.0 - btn_final)[None, :] * bb_steal_ev + btn_final[None, :] * bb_call_payoff)).sum(axis=1)
    bb_ev = float((bb_prior * (bb_final * ev_jam_f + (1.0 - bb_final) * bb_fold_ev)).sum())
    bb_br = float((bb_prior * np.maximum(ev_jam_f, bb_fold_ev)).sum())

    w_mat_f = btn_cond_bb * bb_final[None, :]
    reach_f = w_mat_f.sum(axis=1)
    ev_call_f = (w_mat_f * btn_call_payoff.T).sum(axis=1)
    ev_fold_f = reach_f * btn_fold_ev
    btn_ev_on_jam = float((btn_prior * (btn_final * ev_call_f + (1.0 - btn_final) * ev_fold_f)).sum())
    btn_br_on_jam = float((btn_prior * np.maximum(ev_call_f, ev_fold_f)).sum())
    exploitability = max(0.0, ((bb_br - bb_ev) + (btn_br_on_jam - btn_ev_on_jam)) / 2.0)

    bb_reshove_pct = round(float((combos * bb_final).sum() / 1326.0 * 100.0), 1)
    open_combos = float((combos * btn_open_mask).sum())
    btn_call_of_open_pct = round(float((combos * btn_open_mask * btn_final).sum() / open_combos * 100.0), 1)
    return {
        "spotId": f"bba-reshove-bb-vs-btn-{int(stack_bb)}bb",
        "stackBb": stack_bb,
        "openerPosition": "BTN",
        "openSizeBb": open_size,
        "bbReshovePct": bb_reshove_pct,
        "btnCallOfOpenPct": btn_call_of_open_pct,
        "exploitabilityBb": round(exploitability, 6),
        "provenanceId": PROVENANCE_BBA_RESHOVE,
        "bbReshoveFreqByClass": {hand_classes[i]: round(float(bb_final[i]), 2) for i in range(n) if bb_final[i] >= 0.01},
        "btnCallFreqByClass": {hand_classes[i]: round(float(btn_final[i]), 2) for i in range(n) if btn_final[i] >= 0.01},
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
    for pos, depths in [("SB", [4, 6, 8, 10, 12]), ("BTN", [6, 8, 10, 12])]:
        for d in depths:
            pushfold_rows.append(solve_pushfold_bba(float(d), pos, hand_classes, combos, eq, pairs, p_cond))

    reshove_rows = []
    for d in [15, 20, 25]:
        reshove_rows.append(solve_reshove_bba(float(d), hand_classes, combos, eq, pairs, p_cond))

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
        "export interface BbaPushFoldRow {",
        "  readonly spotId: string;",
        "  readonly jammerPosition: 'SB' | 'BTN';",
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
        "  readonly stackBb: number;",
        "  readonly openerPosition: 'BTN';",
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
        "export function lookupBbaPushFoldRow(jammerPosition: 'SB' | 'BTN', effectiveStackBb: number): BbaPushFoldRow {",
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
        "export function lookupBbaReshoveRow(effectiveStackBb: number): BbaReshoveRow {",
        "  let best = BBA_RESHOVE_TABLE[0]!;",
        "  let bestDiff = Math.abs(best.stackBb - effectiveStackBb);",
        "  for (const row of BBA_RESHOVE_TABLE) {",
        "    const diff = Math.abs(row.stackBb - effectiveStackBb);",
        "    if (diff < bestDiff) {",
        "      best = row;",
        "      bestDiff = diff;",
        "    }",
        "  }",
        "  return best;",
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
