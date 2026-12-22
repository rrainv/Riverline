# Bounded solver work: push/fold, preflop, fallback (plan, 2026-12-21)

Status: PLAN, owner delegated the order ("choose what to do as you wish"). Items marked **needs yes** change an engine surface, add a layer or add data, so `AGENTS.md` section 6 says ask first.

## Why this plan

The neural flop is the only solver piece with an open question (nine-flop gate run in progress, results in `data/gate_c2/`, not committed). Everything else is bounded: a tree of known size, solved on this PC with no Colab and no waiting. Finish it so it never needs worrying about again, then spend whatever is left on the flop.

Rules for this plan: every step runs unattended on this PC (22 threads), ends in something visible in the app, and has a number that decides done. A step with no measurement is not done.

## What exists (read from the repo, not re-timed today)

| Piece | Today | Gap |
|---|---|---|
| Push/fold + ICM | `crates/riverline-solver/src/pushfold.rs` (1,823 lines): 2 to 9 players, Malmuth-Harville ICM, at most 2 callers, exact HU, best-response exploitability reported | Solve time never measured on this PC (plan said under 300 ms). Payouts are a vector, so satellites (equal prizes) probably already work; no test, no preset. No bounties |
| Preflop | `tools/preflop_eqr_solve.py` (Python, NumPy): 17 solved spots = opener vs BB, 100 and 40 bb, cash and tourney BB-ante. Each is a 4-node two-player subgame with a flat equity-realization constant (for example IP 1.06, OOP 0.88) and a wake-up hazard standing in for seats between. Other depths and spot classes are interpolated or mapped (`preflop-interpolator.ts`, anchors 30/60/100/200) | Not a preflop solve of the real multi-seat tree. Realization is a constant, not a function of hand, position and depth. Thin stack ladder. No limp, squeeze, multiway or ICM-aware tournament preflop |
| Turn and river | Exact Rust DCFR, benchmarks pass (`npm run benchmark:solver`) | Not re-timed after the audit changes; no Quick preset |
| Flop | New student `C2_student_1536x6_int8.onnx` (2.67% wMAE INT8). Flop 0: 0.715% pot regret, 25 to 50 s per solve | Nine more flops pending; no faster tier; not wired into the app |

## Phase 1: push/fold, make it final (about 1 day)

1. Time it: HU, 3-max, 6-max, 9-max, ICM and chip EV, on this PC, CPU idle. Target under 300 ms for typical cases; report the real numbers either way.
2. Test and expose satellite structures through the existing `payouts` vector (for example 3 equal prizes of 9). If the model handles it, add a preset; if not, say what is missing.
3. Bounties (PKO): add a bounty term to the terminal values (progressive: half of a covered opponent's bounty goes to the winner, half to the winner's own bounty). Verified only against a small exact HU case worked out by hand with `tools/pushfold_exact.py`. **needs yes** (changes the request type).
4. Raise callers beyond 2 only if the timing in step 1 shows room; otherwise keep the honest "at most 2 callers" label.

Done when: timings are in `SOLVER_PLAN.md`, HU results match `pushfold_exact.py`, satellite and PKO each have one hand-checked case in the tests.

## Phase 2: a real preflop solver in Rust (2 to 3 days)

Replace the two-player subgame with a solve of the whole preflop tree over 169 hand classes, new module `crates/riverline-solver/src/preflop.rs`. **needs yes** (new engine surface).

- Players: 2 to 9. Actions: fold, call, raise to a fixed menu (open, 3-bet, 4-bet, jam), limp optional. Stack ladder dense below 40 bb, 10 bb steps above.
- Algorithm: DCFR over hand classes with exact card-removal weights from `preflop-equity-169x169.json`. For 3+ players there is no unique equilibrium, so the badge stays **Estimated** (the earlier audit already decided this).
- Postflop value: equity realization as a function of position, hand class and SPR, not one constant. First version uses tabulated realization; the next step calibrates it against our own HU flop/turn solves (heads-up spots only, so the check is not circular).
- Outputs the same per-class frequencies the app reads today, so the interpolator and Spot Map keep working. Old tables stay as the fallback until the new ones beat them on the checks below.
- Checks that decide done: (a) HU spots agree with the existing exact HU push/fold at short stacks; (b) best-response exploitability of each solved tree reported and bounded; (c) whole-ladder generation under a few hours unattended; (d) the owner names one reference (their own charts or a source recorded with its licence, see `ENGINE_SPEC_PREFLOP_MULTISPOT.md` D1) and we report the difference per hand, in percentage points. Without a reference there is no accuracy claim.

## Phase 3: flop decision and fast fallback (1 day, after the nine-flop result)

- Median and worst case over the 10 flops at tolerance 0 decide whether the fast neural flop ships as Estimated. The bar from `AF-6` is median at most 1.0% and worst at most 3.0% of pot.
- Quick tier from what already exists: the old v1 student on the one-size menu (about 9 s per 100 iterations, 0.96 to 1.29% regret on two flops) beside the new three-size student. Measure fewer iterations first; no new training.
- Wiring into the app is Wave 3 and changes the engine API. **needs yes**.

## Phase 4: turn and river polish (half a day)

Re-time turn and river on this PC, record in `SOLVER_PLAN.md`, add an iteration-count preset so the user chooses speed or depth. No algorithm changes (`AJ-2`).

## Out of scope for now

Multiway postflop strategy, ICM postflop, PLO, a bigger flop model, AWS round 2. All wait for the Phase 3 numbers.

## Questions

1. Preflop reference: which source do you trust for the check in Phase 2 (d)? Recommendation: your own charts or a licensed source; I do not scrape or guess.
2. OK to add `preflop.rs` and a PKO field (engine surface changes above)? Recommendation: yes, additive only.
