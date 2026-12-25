# Extended Solver Master Roadmap (2026-12-25)

Living plan for the solver-focused stretch approved by the owner on 2026-12-25 (extending past one week to build wider, heavier, higher-leverage solver capabilities, using existing AWS credits and Colab CUs where measurements justify them).

## 0. Guardrails (do not slip up)

- **Authority & rules:** Follow `AGENTS.md` (§3, §4, §6), `docs/DECISIONS.md` (`AK-5`, `AL-2`, `AL-30`..`AL-40`), and `docs/CHECKS.md`. Rust (`crates/riverline-solver`) is the one solver authority; TypeScript solvers stay frozen and retire as Rust/WASM covers them.
- **Zero-blunder priority (2026-12-25):** Average exploitability is a reach-weighted average that hides blunders on rare or human-played lines. Every solver upgrade must pass **human-line zero-blunder checks** (messy human lines: cold calls, limps, huge overbets, short stacks, multiway) and **never read strategy off a `<2%` ghost branch** (either flag clearly or re-solve from realistic ranges).
- **Honesty & scope:** Every solver answer carries its tier (`Exact`, `Verified`, `Estimated`, `Unavailable`), flags rare lines (`<2%`), and never uses fake-GTO wording. No runtime LLM, no real-time assistance.
- **Cloud-first compute discipline (`AL-32`, updated 2026-12-25):**
  - **Lean away from local compute:** the owner's laptop/PC is for coding, builds, and fast tests only — never heavy local datagen, multi-hour preflop solves, or overnight local training.
  - Use existing **AWS credits ($50+ remaining)** for all large `realization_check` (2,000+ flops), full Preflop v3 ladder runs, and postflop datagen; use **Colab (600+ CUs remaining)** for all neural training/distillation.
  - Never exceed credit limits; AWS instances must auto-terminate; review solver/datagen speed before any paid run; run a small proof-of-gain test before large cloud runs; record disjoint seed ranges and exact measured numbers in `docs/SOLVER_PLAN.md`.
- **Verification discipline (`docs/CHECKS.md`):**
  - `npm run check:quick` while working (~50 s), `npm run check:merge` before merging (~90 s), `npm run check:spots` for postflop rules (~30 s).
  - Write the pass line before measuring; stop when decided. Never let a single check over 5 minutes stall a reply.
  - Desktop/Rust tests require `ORT_DYLIB_PATH` set to the full path of `.tmp/ort120/onnxruntime.dll`.
- **Git & releases:** Work on a feature branch per wave/slice. Never merge to `main`, push tags, or publish a release without the owner's explicit yes.

---

## Phase 1: Trust & Foundation Fixes (Local, $0 cloud)

Fix existing correctness and architecture weak spots before building bigger features on top.

1. **Bug 123 (Exact river shove anomaly):** Investigate why `TsJc9s3d3s` (6-max 100 bb, CO v BB, 7x shove) folds A9 98% and calls AA 28%. Determine whether it is a DCFR/indexing/terminal bug or a rare-reach artifact, fix cleanly, add a regression test, and remove it from the known-fault list in `postflopSanity.test.ts`.
2. **Bug 115 (Review hero-card removal):** Stop removing Hero's cards from the opponent's whole range before solving in Review; let the solver apply card removal per combo naturally. Measure impact and add tests.
3. **Bug 117 (Preflop 3-bet/4-bet monotonicity):** Diagnose why 536 of 23,492 spots still fold stronger hands 30%+ more than weaker ones (e.g., JJ vs TT, 77 vs 66) and fix or sharply reduce.
4. **Native Rust Turn Tree (Experiment E5):** Build the turn tree and canonical river branches in Rust instead of JS (removes 326–504 ms UI-thread freeze and 0.3–2 MB IPC payload, and simplifies turn node-locking and ICM). *Requires owner yes on engine API surface change.*

**Gate:** `check:merge` + `cargo test` green; Bug 123 removed from known faults; Bug 115 tested; Bug 117 root cause documented and reduced.

---

## Phase 2: Complete Preflop Solver & Tables (Better `pot_share` Sample + Full Coverage)

Close the biggest everyday coverage gaps in preflop play (`AL-29`, `AL-30`, Bug 69, Bug 95) and eliminate the 176-flop regression noise at its root.

1. **Large-sample `pot_share` measurement FIRST (2,000+ flops):** Measure postflop pot realization with `realization_check` across **2,000+ flops** (vs 176 today) covering SRP, 3-bet, deep, shallow, and **limped pots** (local or short AWS `c7g.16xlarge` burst using existing credits), then refit `pot_share.rs` so pair/hand realization is naturally smooth without small-sample noise.
2. **Limped pots & iso-raise sizing:** `allow_limp` caller-cap bug is fixed (Wave 1). Tune iso-raise sizing over limps (`open_size + 1 bb * limpers`), add `facing_limp` export in `preflop.rs`, and verify one full raked + unraked table before scaling.
3. **Full table expansion:**
   - Table sizes: 2, 3, 4, 5, 6, **native 7**, 8, **and 9 players**.
   - Lines: limped pots, multi-caller pots, **cold 4-bets**, and deep open all-ins.
   - Depths & formats: cash (with/without rake), tournament/ante stacks, **150–200 bb**, and smoother coverage between 15 and 30 bb.
4. **Bug 95 (3-way card removal):** Fix 3-way preflop equity so two opponents cannot hold the same card (eliminates up to 1.6% pot leakage).
5. **Gate:** Every-spot sanity test + **human-line blunder suite** pass (0 AA/KK folds, 0 junk 3-bets, smooth pair/suited ordering, sensible limp/iso ranges); bundle size and startup load time measured and kept within budget.

## Phase 2.5 / Cross-Cutting: Anti-Blunder Infrastructure

1. **Human-line zero-blunder suite:** Expand `postflopSanity.test.ts` and preflop tests to explicitly test messy human-played lines (cold calls, limps, 3x–7x overbets, short stacks, multiway) and fail on any obvious blunder regardless of global exploitability.
2. **Ghost-branch protection:** Never serve noisy strategy off a `<2%` reach branch (including card-removal-aware reach). In Review/Solver, either flag clearly as rough or re-solve the subgame from realistic ranges (`<1 s` river, `2–4 s` turn).

---

## Phase 3: Multiway Postflop — No Dead Ends + 3-Way River Live + 3-Way Turn Benchmark

Close the largest product hole (`AL-2`, `AL-31`).

1. **Wire exact 3-player river solver (`river_multiway.rs`)** into desktop Solver and Review. Label clearly as 3-player max-gain / approximate equilibrium (not a unique 2-player Nash guarantee).
2. **No-dead-end 3+ player flop/turn fallback:** Exact pot price, multiway equity, position-adjusted MDF, and closest heads-up reference — clearly badged as rough/estimated with honest limits.
3. **Benchmark exact 3-player turns:** Measure solve time, memory, and max-gain on representative 3-way turn spots (raise + 2 callers, limped pot, 3-bet pot) to establish real numbers before deciding on Phase 6B cloud training.

**Gate:** 3-way river solves live in Solver + Review; zero dead-end screens for 3+ player hands; written 3-way turn benchmark report in `docs/SOLVER_PLAN.md`.

---

## Phase 4: High-Leverage Mathematical & Exploitative Tools (Turn & River Exact First)

Features that make Riverline uniquely useful for both home-game players and regulars.

1. **Turn Node-Locking + One-Click Macro Exploit Presets:** Extend node-locking from River to Turn in Rust and expose human-friendly exploit presets (*"Villain under-bluffs rivers by 50%"*, *"Villain calls 15% too wide"*, *"Villain never check-raises"*) alongside manual matrix locks.
2. **One-Click "1-Size Simplification" Finder:** Re-solve a Turn, River, or Flop spot restricted to a single bet size and report exact EV cost (`% of pot`) vs the full multi-size mix.
3. **Runout Strategy Heatmaps (Aggregate Reports):** Reuse the 4x13 `HeatGrid` in Solver to show Hero EV, bet frequency, or check-raise frequency across all 48 turn / 46 river cards.
4. **Mathematically Grounded "Why?" Breakdown (Zero LLM):** Compute nut advantage (top-10% equity share), range advantage (mean equity), and card-removal blocker impact directly from the solved tree for the Teacher panel.

---

## Phase 5: Tournament Postflop ICM & Whole-Hand Play vs Solver

1. **ICM / Risk-Premium Postflop Solver:** Apply exact Malmuth-Harville Bubble Factors to Turn & River terminal showdown payoffs (final tables, bubbles, PKO bounty adjustments).
2. **Whole-Hand "Play vs Solver" (`AL-8`):** Play complete hands against the local solver (preflop tables -> 2 s flop -> 3 s turn -> <1 s river) with a post-hand street-by-street EV audit.
3. **Range-vs-Range Equilibrium Evolution Strip:** Visual street-by-street funnel of hand classes (sets, top pair, draws, air) showing how ranges polarize or cap.

---

## Phase 6: Heavy Cloud Upgrades (AWS Credits + Colab CUs — Gated by Proof-of-Gain)

Only after Phases 1–3 give us clean foundations and real benchmarks.

1. **6A. Next-Gen Flop Network (`C5`):**
   - Goal: Wider bet-menu support (beyond fixed `33/75/125%` raise-cap-1), stronger paired-board accuracy (e.g., `TT3`, `AA9`), tighter single-hand EV calibration (so Review can show reliable flop EVs), and calibrated OOD detection.
   - Path: AWS `c7g.16xlarge` spot datagen (sampler v3 + recorded flop leaf questions) + Colab A100 teacher/split-student training.
   - Gate: `golden_flop` median <= 1.0% pot, worst <= 3.0% pot, single-hand EV calibration beats `C4`, and speed stays comfortable on desktop.
2. **6B. 3-Player Multiway Neural Turn/Flop (`AL-31`, `AL-32`):**
   - Path: Small proof-of-gain training experiment first using Phase 3's 3-way turn solver. Present measured gain + AWS/Colab cost to owner before any full run.
   - UX (`AL-31`): `<5 s` rough answer immediately, `<2 min` background refine with clear opt-out.
3. **6C. Multi-Flop Aggregate Study:** Batch-solve 12–24 representative flops (dry, paired, monotone, connected) to study general c-bet rules across textures.
