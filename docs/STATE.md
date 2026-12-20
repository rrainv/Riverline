# State

A snapshot, not a log: what is true now and what is next. Keep it under about 8 KB; when something is finished, replace its line instead of appending. History up to 2026-12-20 is in `docs/archive/STATE_HISTORY_2026-11-14_to_2026-12-20.md`.

**Last updated:** 2026-12-20 (evening). `main` at v0.2.36 plus the tooling and solver-fix branch. No public release yet: GitHub releases (latest tag v0.2.35; v0.2.36 was never tagged) are the owner's audit builds.

## What is true now

**Product.** Desktop app (Tauri, Windows only) and a browser build. Nine rooms: Home, Play, Solver (with Equity), Review (with Record a hand), Nights, Learn, Settings. Three languages (EN, RU, HE with RTL), seven themes. Everything is local; no accounts.

**Recent waves (merged):**
- AB: suit-coloured card text (follows the 2-/4-colour deck), range bar contrast, Lamp-narrated guided walkthrough with stable `data-tour` anchors.
- AC: shared imports validated (night packs through the engine ledger check before any write; spot codes in `src/domain/solver/spotCode.ts`; gauntlet codes); layout (wider rooms, one primary per view, pinned Review table, one Solver navigation level); room scroll restore fixed; per-room window titles; "solver baseline" wording instead of GTO authority (`AH-2`); felt ring and mix-bar pointer no longer widen their panels.
- Health pass (2026-12-20): dead Home code and two unimported modules removed, about 100 unused catalogue keys removed, `.gitignore` fixed, docs archived (see below).
- Tooling and fixes (2026-12-20, `chore/health-tooling`): Vite 8, Vitest 5, Preact 11, TypeScript 7, jsdom 31, Playwright 1.66; oxlint and knip added as gates and to CI. Fixed: Nights dealer hooks after an early return (#38), flaky test teardown that made `npm test` exit 1, DCFR average weight in the TS solvers / preflop script / shipped WASM, non-zero-sum turn range EVs, training full-hand turn solved by the flop solver. Decisions review for the owner: `docs/DECISIONS_REVIEW_2026-12-20.md`.

**Solver.** See `docs/SOLVER_PLAN.md`. 2026-12-20: external audit applied (`SOLVER_PLAN.md` §3b): turn core 1.7x faster with bit-identical labels, O(R) river best response, datagen sampler v3 and interruption-safe shards, thin LTO, preflop tables regenerated. AWS burst 1 done: 250k spots (sampler v2) on Drive `Riverline/data/aws_v2`, one NaN record (old code) now dropped by the trainer; datagen refuses non-finite records. Experiments E1–E7 measured (`SOLVER_PLAN.md` §3c): active-union kept behind `--active-union`; E2, E3, E6 dropped; E4 (DirectML) and E5 (Rust turn tree) parked. Colab step 3 (v2 teacher, 125k baseline on L4) running since 2026-12-20.

## Gates (last full runs)

| Gate | Result |
|---|---|
| `npm run typecheck`, `lint`, `knip`, `check:raw`, `check:copy`, `build` | exit 0 (2026-12-20) |
| `npm test` | 111 files, 409 tests passed |
| `npm run golden` | 2 files, 5 tests passed |
| `npm run benchmark:solver` | 16/16 passed |
| `cargo test --release --lib` (solver crate) | 24 passed; `cargo check` (desktop) clean |
| `npm run audit:layout` (full) | exit 1: 150 failures, all in kit specimen sheets (`kit_button` long Russian label, `kit_choice`); 812 before Wave AC |
| `npm run audit:theme` (full) | exit 1: 38 of 42 runs fail, mostly Hand setup clipping; last run predates the felt-ring fix, re-run needed |

## What is next

1. **Release v0.3.0 "friends beta"** (stabilise, do not add features): green both audits; run one real home-game night with the app (Nights, Record a hand, Review) and log what breaks; fix P1s; decide how Mac friends get it (browser build or a macOS bundle).
2. **Solver:** `docs/SOLVER_PLAN.md` step 3 (v2 teacher runs, data curve, loss tests, distillation), then the AWS bakeoff (~$1) and round 2 (~$40–50) sized from the data curve.
3. **Code health, in small slices:** split the four 2,100–2,800-line rooms (`PostflopSolverView`, `ReviewRoom`, `HandRoom`, `EquityRoom`) and move their inline `loc()` strings into the catalogue at the same time, one room per session; hook dependencies (#40); unused exports from `knip`.
4. **CI:** runs again from 2026-12-20 (#41); expect the two audit jobs to fail until they are green.

## Open with the owner

- Corrections to `docs/DECISIONS_REVIEW_2026-12-20.md` (then appended to `DECISIONS.md`).

- Release channel: should every merged patch auto-update installed copies, or should friends get a slower "stable" channel?
- Mac support: browser build link, or macOS bundle (Apple signing needs a paid developer account).
- Imported night-pack hands and Observed Play statistics (`IDEA_BANK` #99).
- Listening pass on the Kenney CC0 foley (`AG-1`); multi-spot preflop baseline sources (`ENGINE_SPEC_PREFLOP_MULTISPOT.md` `D1`).
- Whether to delete the 72 local branches already merged into `main`.

## Where things are

| Need | File |
|---|---|
| Decisions (append only) | `docs/DECISIONS.md` |
| Solver plan and data | `docs/SOLVER_PLAN.md`, `docs/WAVE2_AWS_SPOT_RUNBOOK.md` |
| Bugs, ideas | `docs/BUG_INBOX.md`, `docs/IDEA_BANK.md` |
| Old audits, playtests, solver critiques | `docs/archive/reports/`, `docs/archive/solver/` |
