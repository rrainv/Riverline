# Solver inventory (read-only, 2026-12-21)

What exists, who is the authority, what the evidence is, where the docs and the code disagree. Evidence tags: **[read]** read in the repo today; **[ran]** run today with output; **[doc]** stated in a doc, not re-checked.

## 1. Layers

| Layer | Where | Authority today | Evidence | Verdict |
|---|---|---|---|---|
| River, HU exact | Rust `river.rs` (709 lines); WASM export for the browser; TS `engine/solver/river-subgame.ts` (803) still present as fallback | Rust (AK-5), TS fallback | Owner measured under 0.25% pot, under 0.5 s [doc]; 24 Rust unit tests [doc] | Strong |
| Turn, HU exact | Rust `turn.rs` (2,093); TS `turn-subgame.ts` (1,519) used by the browser build | Rust on desktop, TS in browser | Owner 2 to 8 s [doc]; golden turn spots in datagen | Strong on desktop |
| Flop, neural | Rust `flop.rs` (1,603) + `onnx_slot.rs` (816, ort) via Tauri command `solve_flop_neural_native`; **desktop only** | Rust | [ran] 10-flop gate, below | Usable, Estimated |
| Flop, exact | TS `flop-subgame.ts` (949) in the web worker; Rust `golden_flop` example (reference only) | TS for the app | [doc] low SPR only | Narrow |
| Push/fold + ICM | Rust `pushfold.rs` (1,823), Tauri `solve_pushfold_native`; TS table `pushfold-table.ts` (6 depth rows) for the browser | Rust on desktop | [read] UI solves natively on mount | See 2 and 3 |
| ICM at the river | TS `engine/solver/icm-river.ts` (458), UI tab "icm_mw" in the Postflop view | TS (frozen under AK-5) | [read] general-sum NashConv result type | **Exists. Earlier plans said none: wrong** |
| Preflop | Python `tools/preflop_eqr_solve.py` generates `engine/personal-strategy/preflop-eqr.ts` (17 spots, two-player subgames); `preflop-interpolator.ts` anchors 30/60/100/200 | Python-generated TS tables | [read] | Thin |
| Multiway | `multiway-honest.ts` (equity, pot odds, break-even; used by the UI); `multiway-heuristic.ts` (texture class + SPR + two scalars, 201 lines) | honest: UI; heuristic: **not used by any UI** | [read] | Facts only in the product |
| Review verdicts | `reviewStore.ts` (price and equity facts); `batchAudit.ts` says "flop solver unavailable until ship gate passes" | Engine equity, not the solver | [read] | **Not wired to the solver** |
| Drills baseline | `engine/training/drill.ts` | board-blind `handStrengthScore(handClass)` plus hand-set cutoffs; returns `tier: 'unavailable'` with empty segments in some branches | [read] | Weakest fallback |

## 2. Duplicate authorities (rule 2: one authority per concept)

1. **Turn and river**: Rust and TS both ship. Rust is the authority on desktop; the browser build still runs TS (turn) or WASM-Rust (river). AK-5 said retire TS street by street; river is partly done, turn is not. The friends beta is Windows-only (AK-18), so the browser path is not what testers use.
2. **ICM**: TS `icm.ts` (UI, playbook, gauntlet) and Rust `pushfold.rs` both implement Malmuth-Harville. Probably fine if they agree; no cross-test found.
3. **Push/fold**: Rust solver (desktop) and a six-row TS table (browser) disagree in kind. The table is HU only, no ante, and `lookupPushFoldRow` picks the nearest row of 3, 5, 8, 10, 12, 15 bb with no interpolation and no note on screen that I saw.
4. **Preflop**: Python generator and TS tables; there is also `preflop-exact.ts` in `engine/`. Not compared.
5. **The "benchmark passes" claim**: `npm run benchmark:solver` (16/16) runs the **TS** solvers. The Rust solvers' evidence is 24 unit tests plus the owner's measurements. The two should not be read as one result.

## 3. Fallbacks and "unavailable" screens

- `drill.ts` returns `tier: 'unavailable'` with no segments for facing-open and similar branches it cannot cover, and uses `handStrengthScore` (class only, no board) otherwise.
- `reviewStore.ts` has 14 places that return `unavailable`; `batchAudit.ts` counts "unavailable flops".
- None of the fallbacks has a measured blunder rate. The one measured thing is the neural flop.
- A seed for the assumption-based multiway engine already exists: `computeMultiwayFixedResponseBetEv` (one street, fixed continue probability per defender, no hand-by-hand ranges). Not wired to the UI.

## 4. Suits

- Core solvers work on all 1,326 combos. Turn merging uses exact suit canonicalization with a runtime symmetry guard that falls back to all cards [doc: audit fixes F1, F4; not re-tested today].
- Class-level (169) layers: preflop tables, push/fold, `drill.ts`, `multiway-heuristic.ts` (texture class only). Preflop and push/fold equities are card-removal-weighted combo counts [doc], so they are right. The board-blind pieces are `drill.ts` and the multiway heuristic.
- A shipped library must key and store by combo and relabel the user's hand with the same suit permutation as the board. No test for that exists yet.

## 5. Gate result: new student, 10 flops, leaf tolerance 0 [ran]

Mean locked regret, % of pot (150 iterations, `golden_v2`, compact 3-bet-pot ranges, 12 bb pot, 42 bb stacks; flops 8 and 9 are 18 bb all-in spots):

| Flop | Regret | | Flop | Regret |
|---|---|---|---|---|
| 0 dry A72r | 0.715 | | 5 broadway KQ9tt | 0.936 |
| 1 wet JT7tt | 1.700 | | 6 mid 952tt | 1.690 |
| 2 paired KK4r | 1.098 | | 7 paired TT3r | 1.222 |
| 3 mono Q83h | 0.619 | | 8 short A72r | 0.550 |
| 4 low 876r | 1.750 | | 9 short JT7tt | 0.199 |

- **Median 1.017%** (line 1.0), **worst 1.750%** (line 3.0), mean 1.048%. On the letter of the gate the median is over the line by 0.017, which 10 flops cannot resolve. The worst case has wide margin.
- Hardest: wet and connected deep boards (low 876r, JT7tt, 952tt) at 1.7 to 1.75%. Easiest: monotone and short-stack spots.
- Solve times (150 iterations, 22-thread laptop): about 37 to 50 s for the 42 bb flops; flops 8 and 9 finished in about 3 minutes including scoring.
- Not exercised: OOD guard and rake gating (plain `.onnx`), single-raised pots, deeper stacks, the other two documented criteria.

## 6. Corrections to earlier statements

- "ICM postflop: none" (my earlier plans): wrong for the river. A TS exact ICM river solver and a UI tab exist. Turn and flop ICM remain absent.
- "Turn and river benchmarks pass" refers to the TS solver.
- "Ryzen, 22 threads": this PC is a Core Ultra 9 185H laptop.
- The preflop "anchors" are 17 solved two-player spots, not a solved preflop tree.

## 7. What this means for the plan

1. The biggest product gap is wiring: Review, walkthrough and drills do not call the solver. Without that, solver quality cannot be felt by a user.
2. The flop is good enough on its own terms (median about 1%, worst 1.75%). Stop here on flop accuracy; remaining flop work is speed, tiers and the library.
3. Clean-up that serves the "clean project" goal: retire the TS turn/flop paths once desktop Rust is the only shipped path, or keep them explicitly as test oracles; cross-test the two ICM implementations; replace the six-row push/fold table or label it.
4. Measure the fallbacks the same way as the solver (blunder rate), starting with `drill.ts` and the Review verdicts.
