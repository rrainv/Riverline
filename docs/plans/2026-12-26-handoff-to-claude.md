# Handoff to Claude — Solver Rollout Checkpoint (2026-12-26)

**Branch & head:** `main` at `fc0eb6d` (all 11 solver waves merged `--no-ff` and pushed to `origin/main`; clean working tree).
**Context:** During the evening of 2026-12-25 / early 2026-12-26, the owner approved the extended solver roadmap (`docs/plans/2026-12-25-solver-master-roadmap.md`) and granted full execution/merge authority on green gates to complete all local solver foundation, feature, and cloud-prep waves.

---

## 1. Everything Completed & Merged (Waves 1–11)

All commits below are on `main` and pushed to `origin/main`:

### Wave 1 (`643af7c`) — Trust Fixes, Limp Prototype, 3-Way River Benchmark
- **Bug 123 fixed:** `isRareLine` (`src/engine-api/street-baseline.ts`, `src/domain/review/streetBaseline.ts`) and `src/domain/review/postflopSanity.test.ts` now check card-removal-aware opponent reach against hero's cards (`TsJc9s3d3s` OOP 7x shove was 99.8% `As`, leaving 0.001% non-blocking reach against `9cAs`/`AsAc`). `KNOWN` fault list in `postflopSanity.test.ts` is now empty.
- **Bug 115 fixed:** `buildPreflopRangesAtFlop` (`engine/personal-strategy/preflop-ranges.ts`) removes only public board cards from villain's range so pairwise card removal runs naturally inside the postflop solver.
- **Bug 117 improved & root-caused:** Enforced `own[hi] >= own[lo]` for pocket pairs in `tools/fit_pot_share.py` -> `crates/riverline-solver/src/pot_share.rs` (0.10% avg pot shift), and added `unweighted_sum` `t^5`-weighted averaging for unreached hands in `crates/riverline-solver/src/preflop.rs`. Verified remaining `facing_5bet` pair inversions (`88` vs `99` at 200 bb) are exact all-in equity/blocker math (`preflop_eq_169.bin`: `88` 46.571% vs `99` 46.512%).
- **Limped-pot prototype (`allow_limp`):** Fixed uncapped-limper bug in `preflop.rs` (`actions_for`) that allowed 6-way showdowns; 6-max 100 bb 2-way limp tree is 1,146 nodes (7.0 s, 0.0033 bb/hand), 3-way is 27,352 nodes.
- **3-player exact river benchmark (`bench_river_three 200`):** Recorded in `docs/SOLVER_PLAN.md` §3f (all 7 spots <= 1% max-gain in 0.02–0.45 s, 0.2–3.2 MB RAM).

### Wave 2 (`861b333`) — Cloud Preflop v3 Prep, 3-Way River IPC/Review, Turn Node-Locking, Blunder Suite, 1-Size Simplification
- **Preflop v3 cloud prep:** Added `sb_bb_limp` + `btn_bb_3bet_40` stories and `--threads` to `src-tauri/examples/realization_check.rs`; added `+1 bb/limper` iso-raise sizing and `facing_limp` export in `preflop.rs`; added `--allow-limp` to `preflop_ladder.rs`; added `'facing_limp'` to `engine/personal-strategy/preflop-ladder.ts`; wrote `tools/aws_preflop_v3.sh`.
- **3-Player Exact River IPC + Review:** Wired `river_multiway::RiverThreeSolver` into Tauri IPC (`solve_river_three_native`, `inspect_native_river_three_node` in `solver_commands.rs`, `request_guard.rs`, `lib.rs`), `src/engine-api/river-three.ts`, and desktop Review (`multiwayBaseline.ts`, `MultiwayBaselineSection.tsx`, EN/RU/HE).
- **Native Turn Node-Locking (closes Bug 110):** Implemented `set_node_lock` + `turn_locked_strat` in `crates/riverline-solver/src/turn.rs`, `locks` in `NativeTurnSolveRequest` + `validate_turn` + `fingerprint_turn`, `tauri-solver-client.ts`, and enabled `locksApplySignal` on desktop Turn in `solverStore.ts`.
- **Anti-Blunder Suite + 1-Size Simplification:** Added `src/domain/review/humanLines.test.ts` (6 tests: cold calls, short stacks, limps, 6x river shoves, card-blocked ghost lines, 4-way multiway) and `engine/solver/simplify.ts` (+ `simplify.test.ts`).

### Wave 3 (`b172ae5`) & Wave 4 (`0035225`) — Math Tools & Solver UI Surfacing
- Added pure-engine `engine/solver/range-advantage.ts` (+ `range-advantage.test.ts`): exact pairwise river range advantage, top-10% nut advantage, and hero value-vs-bluff blocker tilt.
- Added `'under_bluffs'` and `'never_raises'` macro exploit presets to `solverStore.ts` (desktop Turn & River) and surfaced them + `"Simplify to 1 size"` + `"Range & nut advantage"` in `SolverNodePanel.tsx` (EN/RU/HE).
- Added desktop 3-player river Review integration test in `src/domain/review/multiwayBaseline.test.ts`.

### Wave 5 (`87aa75e`) — Turn 4×13 Runout EV Heatmap
- Added pure-engine `engine/solver/runout-strategy.ts` (+ `runout-strategy.test.ts`) and replaced the flat 48-chip ribbon in `SolverNodePanel.tsx` with `HeatGrid variant="runout"` (4 suits × 13 ranks, signed OOP EV shift, best OOP/IP cards, one-click river opening).

### Wave 6 (`e32bede`) — Ghost-Branch One-Click Subgame Re-Solve in Review
- Added `skipPriorNarrowing` to `computeStreetBaseline` (`src/domain/review/streetBaseline.ts`), wired `resolveGhostBranch` in `reviewedHand.tsx` / `ReviewInspector.tsx`, and added a one-click `"Re-solve this street with wider ranges"` button in `StreetBaselineSection.tsx` when `rareLine` triggers on Turn/River, badged honestly as `Re-solved from wider ranges`.

### Wave 7 (`0514a64`) — ICM Bubble-Factor Postflop in Rust River & Turn
- Added `oop_bubble_factor` and `ip_bubble_factor` (`1.0..=5.0`, default `1.0` bit-identical to ChipEV) to `RiverSolverCore` (`river.rs`), `TurnSolverCore` (`turn.rs`), `NativeRiverSolveRequest` / `NativeTurnSolveRequest` (`solver_commands.rs`, `request_guard.rs`), `tauri-solver-client.ts`, `solverStore.ts`, and Solver Options in `SolverConfigPanel.tsx`.
- Added Rust unit test `river::tests::bubble_factor_tightens_bluff_catching_and_matches_chipev_at_one`.

### Wave 8 (`84d9f13`) — Native 3-Player River Mode in Solver Room
- Added `2P / 3P` river toggle and middle-player (`P2`) range input in `SolverConfigPanel.tsx`, wired `solveRiverThreeNative` in `solverStore.ts`, and added `src/ui/rooms/strategy/RiverThreeResultPanel.tsx` (per-player EVs, honest 3-player worst-gain disclaimer, interactive node navigation).

### Wave 9 (`70e4122`) — Cloud Cost/Auto-Terminate Hardening, Bug 95 Fix, Node Range Composition Strip
- **Sub-agent cloud audit & fixes:**
  - `src-tauri/examples/realization_check.rs` + `src-tauri/src/onnx_slot.rs`: switched from 1 shared `TractTurnOracle` (which serialized 64 threads and thrashed `SplitParts`'s 1-flop board cache 60×) to **1 oracle per worker thread** with `ORT_INTRA_THREADS=1` and `RAYON_NUM_THREADS=1`.
  - `tools/aws_preflop_v3.sh`: added Linux GTK/WebKit dev packages, `python3-numpy` (fixing Ubuntu 24.04 PEP 668), AWS CLI v2 install, `dist/` + `src-tauri/resources/onnxruntime.dll` placeholders for `tauri::generate_context!()`, OS-level 120-minute hard shutdown failsafe (`sudo shutdown -h +120`), `export HOME="${HOME:-/root}"` before `set -u`, `trap cleanup EXIT INT TERM` with log flush & bounded-timeout S3 upload (`--cli-connect-timeout 15 --cli-read-timeout 30`), IMDSv2 Spot 2-minute watcher, and 5-minute S3 cache sync. Recommended instance: `c7a.16xlarge` Spot (~20–35 min, ~$0.25–$0.45).
  - `tools/fit_pot_share.py` + `realization_check.rs`: unraised `sb_bb_limp` now writes `-1` and maps to `0.0` neutral (matching `pot_share.rs`); fixed `btn_bb_3bet_40` SPR (`30.0 / 20.5`).
  - `tools/riverline_colab.ipynb`: added Cell 8 (`AUTO_DISCONNECT = True` -> `runtime.unassign()`).
- **Bug 95 fixed (`crates/riverline-solver/src/threeway.rs`, `preflop.rs`):** Replaced independent 2-way `p_cond` products with exact mutual 3-way card removal (`exact_three_way_p_cond` + joint mass tensor), tightening 3-way pot conservation from `< 2%` to `< 0.2%`. Marked fixed in `docs/BUG_INBOX.md`.
- **Node Range Composition & Polarization Strip:** Added `src/domain/solver/rangeEvolution.ts` (+ `rangeEvolution.test.ts`) and rendered live hand-category shares (`Sets+`, `Two pair`, `Top/Overpair`, `Mid/Weak pair`, `Draws`, `Air`) and their bet/raise frequencies in `SolverNodePanel.tsx`.

### Wave 10 (`660bfe1`) — Native Turn Exact Equilibrium River Runouts + 12-Flop Aggregate Study
- Added `TurnSolverCore::river_runout_evs()` in `crates/riverline-solver/src/turn.rs` (expands suit-isomorphic twins to all 48 live river cards with exact equilibrium OOP/IP EVs; unit-tested by `river_runout_evs_average_to_turn_root_ev`), wired through `NativeRiverSolveResponse.river_runouts` (`solver_commands.rs`) and `tauri-solver-client.ts`. Desktop Turn solves now render exact equilibrium 4×13 runout heatmaps.
- Added 12-Flop Aggregate Study (`src/domain/solver/aggregateFlopStudy.ts`, `aggregateFlopStudy.test.ts`, `src/ui/rooms/strategy/AggregateFlopStudyPanel.tsx`, mounted in `PostflopSolverView.tsx` on Flop) solving hero's current ranges across `CANONICAL_12_FLOPS` (~18 s on desktop) with one-click flop inspection.

### Wave 11 (`fc0eb6d`) — Experiment E5 JS Turn Setup Speedup + Phase 3.3 3-Way Turn Benchmark
- Eliminated the 326–504 ms JS UI-thread freeze before desktop Turn solves (`engine/solver/turn-subgame.ts`, `tauri-solver-client.ts`): `solvesElsewhere: true` skips the 48×1,128 redundant JS 7-card evaluations and `O(48 * R^2)` loop, preparing a full 1,128-combo × 48-river turn spec in **13 ms** (`engine/solver/turn-subgame-fast-prep.test.ts`).
- Added `crates/riverline-solver/examples/bench_turn_three.rs` and recorded exact 3-player Turn->River feasibility numbers in `docs/SOLVER_PLAN.md` §3g (3-bet 3-way turns: 112 MB / ~3–5 s parallel; SRP: ~2.0 GB; limped: ~5.0 GB ungrouped -> confirms river-leaf grouping or a Phase 6B neural leaf value model is needed for wide 3-way turns).

---

## 2. Verified Gates at Checkpoint (`fc0eb6d`)

- `cargo test --release --manifest-path crates/riverline-solver/Cargo.toml`: **60 passed, 0 failed** (59 full suite + `river_runout_evs_average_to_turn_root_ev`).
- `cargo test --release --manifest-path src-tauri/Cargo.toml` (with `ORT_DYLIB_PATH=$PWD\.tmp\ort120\onnxruntime.dll`): **46 passed, 0 failed**.
- `npx vitest run src/domain/review/postflopSanity.test.ts` (fresh `solve_server.exe` refresh): **80 spots, 229 streets, 3,987 decisions, 875,720 hands, 0 failed, 0 stale, 0 reached faults** (note: `data/` is gitignored; local `data/saved-spots` is freshly populated).
- `npm run check:merge` (Wave 9) + `npm run check:quick` (Wave 11): **passed** (`check:copy`, `lint`, `check:raw`, `typecheck`, `knip`, `all tests`, `golden`, `saved spots 1/4–4/4`).
- `npm run audit:layout -- --room=strategy,review`: **198 states (Wave 8) & 110 states (Wave 10) across 7 themes × 3 languages × 2 viewports, 0 failures, 0 page errors**.
- `npm run audit:theme -- --room=strategy,review --no-build`: **22 runs, 0 failed runs, 0 contrast failures, 0 dark artifacts, 0 clipped text**.

---

## 3. What Is Next (Priority Order for Claude / Owner)

1. **AWS Preflop v3 Cloud Run (~25–35 min, ~$0.25–$0.45 on 1× `c7a.16xlarge` Spot):**
   - Local laptop has no `aws` CLI or `~/.aws` credentials. Owner launches `tools/aws_preflop_v3.sh` via AWS CloudShell with `--instance-initiated-shutdown-behavior terminate` and `SpotInstanceType=one-time`.
   - After completion, pull `flops2000_seed2026.tsv`, `pot_share.rs`, and `preflop-ladder-v3.json.gz` from S3, integrate the new Preflop v3 ladder into `engine/personal-strategy/` (verify bundle size, startup load time, and `preflopSanity` / `humanLines` / `randomHands` tests; note `preflop_ladder.rs:285` still emits `"schema":"riverline-preflop-ladder/v2"` so downstream loader stays compatible unless intentionally bumped).
2. **Owner Desktop QA & Pre-Release Build:**
   - All Waves 1–11 are on `main` (`fc0eb6d`), not yet tagged or tested visually by the owner on the Windows Tauri desktop app. Cut a pre-release audit build once Preflop v3 lands (or earlier if the owner wants to try Waves 1–11 first).
3. **Phase 6A (`C5` Flop Network on AWS + Colab A100/L4):**
   - Use `tools/aws_spot_worker.sh` (`SAMPLER=v3`) for wider bet-menu / paired-board datagen and `tools/riverline_colab.ipynb` (with Cell 8 auto-disconnect) for training/distillation, gated by `golden_flop` median <= 1.0% / worst <= 3.0% pot.
4. **Phase 6B (3-Player Multiway Turn/Flop) — Optional:**
   - Guided by `docs/SOLVER_PLAN.md` §3g: exact 3-way 3-bet turns (112 MB) can be wired directly if desired; general SRP/limped 3-way turns need `RiverGroups` or a small proof-of-gain neural leaf experiment before any full cloud run.

---

## 4. Operational Notes / Gotchas for Next Session

- Always set `$env:ORT_DYLIB_PATH="$PWD\.tmp\ort120\onnxruntime.dll"` before running `src-tauri` tests or `postflopSanity.test.ts`.
- Always use `cargo test --release` for `crates/riverline-solver` (debug mode times out on 6-max preflop & 3-way river tests).
- `tools/solve-bridge.mjs` hashes `crates/riverline-solver/src`, `src-tauri/resources/models`, `src-tauri/src/solver_commands.rs`, and `src-tauri/src/onnx_slot.rs`; batch Rust edits before rebuilding `solve_server.exe` and refreshing `data/saved-spots` (~6–7 min).
- Russian copy gate (`npm run check:copy`) enforces «стрит» (never «улица»), «вы», «валью», and bans em/en dashes in product sentences.
