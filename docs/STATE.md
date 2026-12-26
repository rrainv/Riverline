# State

**Read first:** `docs/plans/2026-12-26-handoff-to-claude.md` (solver waves 1–11 checkpoint & next steps) and `docs/plans/2026-12-25-handoff.md`.

A snapshot, not a log: what is true now and what is next. Keep it under about 8 KB; when something is finished, replace its line instead of appending. History up to 2026-12-20 is in `docs/archive/STATE_HISTORY_2026-11-14_to_2026-12-20.md`.

**Last updated:** 2026-12-26. v0.5.0 is stable (installed copies). v0.5.1 is a pre-release audit build, not tried by the owner. `main` is well past it (solver waves 1 to 11 and the fixes below), in no published build.

## What is true now

**Product.** Desktop app (Tauri, Windows only) and a browser build. Nine rooms: Home, Play, Solver (with Equity), Review (with Record a hand), Nights, Learn, Settings. Three languages (EN, RU, HE with RTL), seven themes. Everything is local; no accounts.

**2026-12-26, merged:** change one recorded action and keep what still fits; advice against limpers follows position and stacks (bug 124, a rule of thumb); the Solver marks a hand as rough when its blockers make the line rare; the ICM river solve is labelled Estimated, not Exact; a told hand reads "three bet" and "8 of clubs".

**Next: preflop v3 cloud run** (`tools/aws_preflop_v3.sh`, 1,000 flops, no limps, one to two hours, about $2 of AWS credits). Script reviewed and fixed; waits for the owner to sign in to AWS in the browser pane. Then: put the new ladder in `engine/personal-strategy/data/`, run the sanity suites, compare with v2.

**Recent waves (merged unless said):**
- **2026-12-26, solver wave 11 (Experiment E5 turn UI-freeze fix + Phase 3.3 3-way turn benchmark):**
  - Eliminated the 326–504 ms JS UI-thread freeze before desktop Turn solves (`engine/solver/turn-subgame.ts`, `tauri-solver-client.ts`): `solvesElsewhere: true` now skips all 48×1,081 redundant 7-card evaluations and the `O(48*R^2)` loop, preparing a full 1,081-combo 48-river turn spec in `< 10 ms`.
  - Added `crates/riverline-solver/examples/bench_turn_three.rs` and recorded exact 3-player Turn->River RAM/speed feasibility numbers in `docs/SOLVER_PLAN.md` §3g (3-bet 3-way turns: 112 MB / ~3–5 s parallel; SRP: ~2 GB; limped: ~5 GB ungrouped).
- **2026-12-26, solver wave 10 (native Turn exact equilibrium runouts + 12-Flop Aggregate Study):**
  - Added `TurnSolverCore::river_runout_evs()` in `turn.rs` (expands suit-isomorphic twins to all 48 live river cards with exact equilibrium EVs), wired through `NativeRiverSolveResponse.river_runouts` (`solver_commands.rs`) and `tauri-solver-client.ts` so desktop Turn solves render exact equilibrium 4×13 runout heatmaps.
  - Added 12-Flop Aggregate Study (`src/domain/solver/aggregateFlopStudy.ts` + `AggregateFlopStudyPanel.tsx`) solving hero's current OOP/IP ranges across `CANONICAL_12_FLOPS` (~18 s on desktop) with per-flop and average c-bet/check frequencies and one-click flop inspection.
- **2026-12-25, solver wave 9 (cloud cost/auto-terminate hardening, Bug 95 exact 3-way card removal, range composition strip):**
  - Audited & fixed AWS Preflop v3 pipeline (`tools/aws_preflop_v3.sh`, `realization_check.rs`, `onnx_slot.rs`, `fit_pot_share.py`, `riverline_colab.ipynb`): 1 `TractTurnOracle` per worker thread (`ORT_INTRA_THREADS=1`, `RAYON_NUM_THREADS=1`) eliminating 60× board-cache thrashing & mutex serialization; Linux Tauri deps + `dist/`/`onnxruntime.dll` placeholders; neutral unraised `sb_bb_limp` feature; OS-level 120m failsafe shutdown + IMDSv2 Spot watcher + S3 cache sync + bounded-timeout `cleanup()`; Colab `runtime.unassign()` auto-disconnect cell.
  - Fixed Bug 95: exact 3-way mutual card removal (`exact_three_way_p_cond` in `threeway.rs` + joint mass tensor in `preflop.rs`), tightening 3-way pot conservation from < 2% to < 0.2%.
  - Added live node Range Composition & Polarization strip (`src/domain/solver/rangeEvolution.ts` + `SolverNodePanel.tsx`) showing hand-category shares and bet/raise frequencies at every solved node.
- **2026-12-25, solver waves 4–8 (full solver feature rollout, all merged to `main`):**
  - Wave 4: Surfaced `'under_bluffs'` & `'never_raises'` exploit preset chips + notes, `"Simplify to 1 size"` button + EV-cost readout, and `"Range & nut advantage"` panel in `SolverNodePanel.tsx` (EN/RU/HE).
  - Wave 5: Added pure-engine 4×13 turn runout heatmap (`engine/solver/runout-strategy.ts`) wired into `solverStore.ts` and `SolverNodePanel.tsx` via `HeatGrid variant="runout"` (works on both browser & native turn solves; clickable cards open river runouts).
  - Wave 6: Added one-click ghost-branch re-solve (`skipPriorNarrowing`) in Review (`streetBaseline.ts`, `reviewedHand.tsx`, `ReviewInspector.tsx`, `StreetBaselineSection.tsx`) for rare turn/river lines, badged honestly as `Re-solved from wider ranges`.
  - Wave 7: Added ICM bubble-factor payoff scaling (`oop_bubble_factor`, `ip_bubble_factor`, default `1.0` bit-identical to ChipEV) to Rust `RiverSolverCore`, `TurnSolverCore`, `solver_commands.rs`, `request_guard.rs`, `tauri-solver-client.ts`, `solverStore.ts`, and Solver Options UI (`SolverConfigPanel.tsx`); refreshed `data/saved-spots` (80/80 spots, 875,720 hands, 0 reached faults).
  - Wave 8: Added native 3-player river mode (`2P / 3P` toggle, 3rd player range input, `RiverThreeResultPanel.tsx` with per-player EVs, honest 3-player worst-gain disclaimer, and interactive node navigation) to the Solver room.
- **2026-12-25, solver wave 3 (range/nut advantage & blocker engine, macro exploit presets, 3-way river Review test):**
  - Added exact river `computeRangeAdvantageBreakdown` (`engine/solver/range-advantage.ts`): pairwise range advantage, top-10% nut advantage, and hero card-removal blocker tilt on villain's value vs bluff combos.
  - Added `'under_bluffs'` and `'never_raises'` macro exploit presets to `solverStore.ts` (live on both desktop Turn and River).
  - Added desktop 3-player exact river integration test in `src/domain/review/multiwayBaseline.test.ts`.
- **2026-12-25, solver wave 2 (cloud-ready Preflop v3 prep, 3-player river IPC/Review, Turn node-locking, human-line blunder suite, 1-size simplification):**
  - Block 1: `realization_check.rs` now includes `sb_bb_limp` + `btn_bb_3bet_40` stories and `--threads` parallelism (`fit_pot_share.py` SPR map updated); `preflop.rs` adds `+1 bb/limper` iso-raise sizing and `facing_limp` export when `allow_limp` is on; `preflop_ladder.rs` adds `--allow-limp`; `tools/aws_preflop_v3.sh` ready for one-paste 2,000-flop + Preflop v3 cloud build (~30 min, ~$0.50 AWS).
  - Block 2: Wired Rust `river_multiway::RiverThreeSolver` into Tauri IPC (`solve_river_three_native`, `inspect_native_river_three_node`) with `request_guard` validation, `src/engine-api/river-three.ts`, and desktop Review `MultiwayBaselineSection` (with EN/RU/HE copy).
  - Block 3: Added native Turn node-locking to `TurnSolverCore` (`turn.rs`), `solve_turn_native`, `request_guard`, `tauri-solver-client.ts`, and enabled desktop Turn locking & exploit presets in `solverStore.ts` (closing Bug 110's turn gap).
  - Block 4: Added `src/domain/review/humanLines.test.ts` (zero-blunder suite on cold calls, limps, 6x overbets, short stacks, ghost lines, multiway) and `engine/solver/simplify.ts` (`evaluateSingleSizeSimplification`).
- **2026-12-25, solver wave 1 (trust fixes, limp prototype, 3-way river benchmark):**
  - Bug 123 fixed: `isRareLine` (`street-baseline.ts`) and `postflopSanity.test.ts` now check card-removal-aware opponent reach against hero's cards (`TsJc9s3d3s` OOP shove was 99.8% `As`, leaving 0.001% non-blocking reach against `9cAs`/`AsAc`). `KNOWN` fault list in `postflopSanity.test.ts` is now empty.
  - Bug 115 fixed: `buildPreflopRangesAtFlop` removes only public board cards from the opponent's range so pairwise card removal runs inside the postflop solver without distorting villain's equilibrium.
  - Bug 117 investigated & improved: `fit_pot_share.py` / `pot_share.rs` now enforces `own[hi] >= own[lo]` for pocket pairs (0.10% avg pot shift), and `preflop.rs` averages unreached hands (`unweighted_sum`) instead of taking the last iterate. Remaining `facing_5bet` pair inversions (e.g. `88` vs `99` at 200 bb) are verified exact all-in equity/blocker math (`preflop_eq_169.bin`: `88` 46.571% vs `99` 46.512%).
  - Limped-pot prototype (`allow_limp`): found and fixed an uncapped-limper bug in `preflop.rs` (`actions_for`) that allowed 6-way showdowns; fixed 6-max 100 bb 2-way limp tree is 1,146 nodes (7.0 s, 0.0033 bb/hand expl), 3-way is 27,352 nodes.
  - 3-player exact river benchmark (`bench_river_three`, 200 passes, parallel): all 7 spots reach <=1% max-gain in 0.02 to 0.45 s and 0.2 to 3.2 MB RAM.
  - Extended solver roadmap written in `docs/plans/2026-12-25-solver-master-roadmap.md`.
- **2026-12-25, real seat counts (`AL-39`):** a recorded hand may have 2 to 8 seats; a pasted 4-player hand is judged as 4-handed (before: 6). Seven uses the 8-player preflop tables minus the first seat, and says so. A night's quick hand now defaults to its number of players (3 or more). Old hands are unchanged.
- **2026-12-25, after-the-flop check:** 80 random spots through the desktop solvers (rerun clean), asking every hand for answers that cannot be right (`postflopSanity.test.ts`, needs the desktop solver). Lines the solver plays under 2% of the time are rough, and the Solver and Review now say so (bug 122; Review's note not seen on the desktop yet). Junk re-raises before the flop explained (bug 121): no re-solve needed. Flop solves now use 60 rounds instead of 120 (bug 118): faster, under 1% of the pot lost on the four flops scored.
- **2026-12-25, junk research:** a caller the tables almost never have now gets an assumed range and Review says so (bug 120); 45 preflop spots that played junk are dropped for the nearest sound answer (bug 121); cutting junk for speed is not worth it (`IDEA_BANK.md` 110). Also the taskbar flashes when a long solve ends while you are elsewhere, and the desktop app reopens where you left it (neither seen on the desktop yet).
- **2026-12-24, small honesty fixes and a click-through:** the Solver says when a flop is outside the network's training; bet sizes named by what is bet; range grids no longer overlap on a laptop; Hebrew teacher shows boards in order; leftover English translated. Found: flop answers move a lot past 120 iterations (bug 118).
- **2026-12-24, preflop check:** every stored spot (40911) is now asked in tests, plus 3000 random hands through Review. No spot folds aces; none folds kings first in or to one raise (before: 1037 and 251). Stronger hands folding more than weaker ones remain in some 3-bet and 4-bet spots (bug 117).
- **2026-12-24, the owner's nine screen findings:** Review, Home, Solver (both ranges as grids), Nights, Learn (each concept in plain words), Pokerdle, duel and Gauntlet start screens reworked; the lamp is Ламп / לאמפ; tour Show all and Skip fixed. Not yet seen by the owner.
- **2026-12-24, later:** every desktop solve is kept, listed in Solver, with the exact space used in Settings (`AL-38`); Review's answers street by street while a hand is entered (off until turned on); wrong answers and broken links from a walkthrough fixed; hands told in plain words; plans and drills at 4 and 5 players too; an exact three-player river solver, not in the interface yet.
- Stable update channel (`AK-17`, `docs/RELEASING.md`): tags publish pre-release audit builds; `npm run release:promote` makes one the stable build installed copies update to. v0.5.0 is the current stable.
- Feature tours (`AK-19`): the guided tour is a runner for short tours you do yourself (a step waits for the real action). Five tours: Deal a hand, Solve a spot, Record and Review, Equity with ranges, Run a game night. Started from Show me, the top-bar Help button, the palette or Learn's Guides; the welcome tour is 7 steps and ends in a tour chooser. Never-opened rooms and sub-tabs carry a dot on fresh installs (Settings, Teacher, to turn off).
- **Night run (2026-12-23, `AL-9` to `AL-27`).** A hand can be told in plain words in three languages, with your own cards in the sentence; a line that cannot be read stays with its reason. Review says what each action is worth and solves show progress and time left; the Solver room and Review give one answer. Saved library finds the hands worth a look; missed drills return on Home after 1, 3 and 7 days. Main screens fit a laptop (bug 74 for the rest). Russian says «вы» everywhere; leftover English was translated. Daily spot at Home's centre (60 spots). Ideas for later: `docs/FUTURE.md`.
- Review solver baselines (`AL-1`, `AL-2`): each recorded hero decision shows where the played action sits in a baseline mix for the exact hand. Preflop from the solved tables; flop from the neural flop solve; turn and river from the exact solvers, with ranges narrowed street by street. Heads-up pots, desktop only for the flop. Always Estimated. Each street is solved once, in the background. Not yet: rake, fallback hints.
- **Teacher (2026-12-22, v0.3.2):** one judge (`engine/narrative/judge.ts`, `docs/plans/2026-12-22-teacher-judge-design.md`) keeps drill, duel and Review quiet on easy preflop decisions; otherwise it says which hand of that kind and which seat changes the answer, and names your hand after the flop. "Why this action?" compares the play with the baseline. Drills grade against the solved preflop tables. The owner has not yet tried it; table oddities are bug 67.
- **Preflop tables v2 (`AL-29`):** 2, 3, 6 and 8 players, three formats, 10 to 200 bb, up to three players to a flop, callers named, cold 3-bets answered. Pot shares are measured, not assumed. 4 and 5 players were added later on 2026-12-24 and 7 borrows the 8-player tables; 9 is missing; no limps or cold 4-bets yet.
- **Reviews of 2026-12-24:** ten confirmed bugs in nights, imported hands, backups and Observed Play, all fixed (`BUG_INBOX.md` 96 to 108). Every shipped part's licence goes in the installer (`npm run licences`). Presets no longer carry names from the owner's games (`AL-33`).
- Structure and speed (2026-12-22, `chore/speed-and-structure`): the four largest screens are split into a state file and panel files; `.test.ts` runs in Node, component tests in jsdom; the CI audits run as six parallel jobs; the engine is marked side-effect free (`package.json`), which keeps the 5 MB preflop table out of both background workers (dist 19 MB to 8 MB). Next largest files: `trainingStore.ts`, `eventLog.ts`, `equityStore.ts`.
- Test evening (v0.3.3): 800 random hands through the app's own code; what it found is fixed except bug 69.
- Tooling (2026-12-20): Vite 8, Vitest 5, Preact 11, TypeScript 7; oxlint and knip are gates. Decisions review: `docs/DECISIONS_REVIEW_2026-12-20.md`.

**Solver.** `docs/SOLVER_PLAN.md` holds every number. Turn and river are solved exactly, the flop with a two-part neural network at the turn (`AL-35`, 15.9 MB). Turn bet sizes were compared with an independent solver on 12 turns: ours gives up 0.002 to 0.179% of the pot. A flop strategy loses 0.28% of the pot on average against perfect play on 18 exactly scored flops, 0.68% on the worst. Speed on the owner's machine: flop about 1.6 to 2.4 s, hard turns 2 to 5 s, up to 7 s with two flush draws (stopping at 1% of the pot, `AL-37`, on `main` after v0.4.1), river under 1 s.

## Gates (last full runs)

| Gate | Result |
|---|---|
| `npm run typecheck`, `lint`, `knip`, `check:raw`, `check:copy` | exit 0 (2026-12-24) |
| `npm test` | 155 files, 770 tests passed (2026-12-24) |
| `npm run golden` | exit 0 (2026-12-24) |
| `npm run audit:layout` | per merged room, 0 failures (2026-12-24); full run is CI's |
| `npm run audit:theme` | per merged room, clean (2026-12-24); full run is CI's |
| `cargo test` | solver crate 59, desktop app 46 passed (`--release`, 2026-12-25) |
| Solver benchmark | 16 of 16 (2026-12-24, before these merges) |

## What is next

Owner order `AL-30` (2026-12-24), plan `docs/plans/2026-12-24-turns-preflop-multiway.md`:

1. **Turns** as fast as flops: done (`AL-37`). Next, flops towards 1 s, then next cards solved ahead and weaker computers.
2. **Preflop complete:** every table size from 2 to 9, limps, several callers, cold 4-bets.
3. **Multiway postflop:** exact three-player rivers as the reference, then turns, a small training test, then a cost to the owner.
4. Alongside: whole hands against the solver (`AL-8`), street by street study, every solve kept, a polish stretch with a finish line before friends get it.

## Open with the owner

Decisions review answered 2026-12-20 (`DECISIONS.md` AK). Still open:
- Terminology clash: Play room and Personal Strategy "Game" are both «Игра» / «משחק» (`TERMINOLOGY.md`).
- Imported night-pack hands and Observed Play statistics (`IDEA_BANK` #99).
- Listening pass on the Kenney CC0 foley (`AG-1`); multi-spot preflop baseline sources (`ENGINE_SPEC_PREFLOP_MULTISPOT.md` `D1`).
- Before any public release: repository private plus a releases-only host (`AK-11`); trademark and legal reading (A1.7, F16).

## Where things are

| Need | File |
|---|---|
| Decisions (append only) | `docs/DECISIONS.md` |
| Solver plan and data | `docs/SOLVER_PLAN.md`, `docs/WAVE2_AWS_SPOT_RUNBOOK.md` |
| Bugs, ideas | `docs/BUG_INBOX.md`, `docs/IDEA_BANK.md` |
| Old audits, playtests, solver critiques | `docs/archive/reports/`, `docs/archive/solver/` |
