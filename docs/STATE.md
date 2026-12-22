# State

A snapshot, not a log: what is true now and what is next. Keep it under about 8 KB; when something is finished, replace its line instead of appending. History up to 2026-12-20 is in `docs/archive/STATE_HISTORY_2026-11-14_to_2026-12-20.md`.

**Last updated:** 2026-12-22. `main` at v0.3.2 (pre-release: quiet teacher, "Why this action?", drills on the solved preflop tables, fixes 49, 65, 66). Not promoted: installed copies are offered v0.2.35, the latest stable. No public release yet.

## What is true now

**Product.** Desktop app (Tauri, Windows only) and a browser build. Nine rooms: Home, Play, Solver (with Equity), Review (with Record a hand), Nights, Learn, Settings. Three languages (EN, RU, HE with RTL), seven themes. Everything is local; no accounts.

**Recent waves (merged):**
- AB: suit-coloured card text (follows the 2-/4-colour deck), range bar contrast, Lamp-narrated guided walkthrough with stable `data-tour` anchors.
- AC: shared imports validated (night packs through the engine ledger check before any write; spot codes in `src/domain/solver/spotCode.ts`; gauntlet codes); layout (wider rooms, one primary per view, pinned Review table, one Solver navigation level); room scroll restore fixed; per-room window titles; "solver baseline" wording instead of GTO authority (`AH-2`); felt ring and mix-bar pointer no longer widen their panels.
- Stable update channel (`AK-17`, `docs/RELEASING.md`): tags publish pre-release audit builds; `npm run release:promote` makes one the stable build installed copies update to. v0.2.35 is the current stable.
- Feature tours (`AK-19`): the guided tour is a runner for short tours you do yourself (a step waits for the real action). Five tours: Deal a hand, Solve a spot, Record and Review, Equity with ranges, Run a game night. Started from Show me, the top-bar Help button, the palette or Learn's Guides; the welcome tour is 7 steps and ends in a tour chooser. Never-opened rooms and sub-tabs carry a dot on fresh installs (Settings, Teacher, to turn off).
- Home with two equal front doors (`AK-1`, `AK-15`): Play now (felt, Deal a hand, duel, sandbox, Daily spot, all ways to play) and Your hands (next step with its reason, two more steps, live game night, all your hands); Studio modes column removed; Home's inline strings moved into the catalogue.
- Review solver baselines (`AL-1`, `AL-2`, plan `docs/plans/2026-12-21-wiring-slice.md`): each recorded hero decision shows where the played action sits in a baseline mix for the exact hand. Preflop from the anchors; flop from the neural flop solve; turn and river from the exact solvers, with ranges narrowed street by street from the preflop anchors. Heads-up pots, desktop only for the flop. Always Estimated. Needs the C2 model and its manifest in the models folder. The old Review "Solver check" (fixed ranges) is removed. Not yet: cancel for the flop solve, rake, solve caching across decisions, fallback hints, multiway.
- **Teacher (2026-12-22, v0.3.2):** one judge (`engine/narrative/judge.ts`, `docs/plans/2026-12-22-teacher-judge-design.md`) keeps drill, duel and Review quiet on easy preflop decisions; otherwise it says which hand of that kind and which seat changes the answer, and names your hand after the flop. "Why this action?" compares the play with the baseline. Drills grade against the solved preflop tables. Flop answers not yet checked in the desktop app. The owner has not yet tried it; table oddities are bug 67.
- **Preflop solver (2026-12-22):** `preflop.rs` solves 2, 3, 6 and 8 handed trees, three formats, 10 to 200 bb (150 trees, about a minute to regenerate); the app reads them (`engine/personal-strategy/data/`), adjusting by price for other open sizes. They pass all 1,743 obvious decisions (the formula anchors fail 91); the formulas differ from them on 23.7% of decisions. Realization by hand class is this project's assumption, not a measurement (the closed-loop check, design step 2.4, is not run). Blunder benchmark tooling and a multiway engine (`engine/multiway/`, nothing on screen) are committed. Merged to `main` and pushed 2026-12-22 (no new tag or release).
- Structure and speed (2026-12-22, `chore/speed-and-structure`): the four largest screens are split into a state file and panel files; `.test.ts` runs in Node, component tests in jsdom; the CI audits run as six parallel jobs; the engine is marked side-effect free (`package.json`), which keeps the 5 MB preflop table out of both background workers (dist 19 MB to 8 MB). Next largest files: `trainingStore.ts`, `eventLog.ts`, `equityStore.ts`.
- Health pass (2026-12-20): dead Home code and two unimported modules removed, about 100 unused catalogue keys removed, `.gitignore` fixed, docs archived (see below).
- Tooling and fixes (2026-12-20, `chore/health-tooling`): Vite 8, Vitest 5, Preact 11, TypeScript 7, jsdom 31, Playwright 1.66; oxlint and knip added as gates and to CI. Fixed: Nights dealer hooks after an early return (#38), flaky test teardown that made `npm test` exit 1, DCFR average weight in the TS solvers / preflop script / shipped WASM, non-zero-sum turn range EVs, training full-hand turn solved by the flop solver. Decisions review for the owner: `docs/DECISIONS_REVIEW_2026-12-20.md`.

**Solver.** See `docs/SOLVER_PLAN.md`. 2026-12-20: external audit applied (`SOLVER_PLAN.md` §3b): turn core 1.7x faster with bit-identical labels, O(R) river best response, datagen sampler v3 and interruption-safe shards, thin LTO, preflop tables regenerated. AWS burst 1 done: 250k spots (sampler v2) on Drive `Riverline/data/aws_v2`, one NaN record (old code) now dropped by the trainer; datagen refuses non-finite records. Experiments E1–E7 measured (`SOLVER_PLAN.md` §3c): active-union kept behind `--active-union`; E2, E3, E6 dropped; E4 (DirectML) and E5 (Rust turn tree) parked. Colab step 3 (v2 teacher, 125k baseline on L4) running since 2026-12-20.

## Gates (last full runs)

| Gate | Result |
|---|---|
| `npm run typecheck`, `lint`, `knip`, `check:raw`, `check:copy`, `build` | exit 0 (2026-12-20, merged into `main`) |
| `npm test` | 111 files, 409 tests passed (2026-12-20, merged into `main`) |
| `npm run golden` | 2 files, 5 tests passed |
| `npm run benchmark:solver` | 16/16 passed |
| `cargo test --release --lib` (solver crate) | 24 passed; `cargo check` (desktop) clean |
| `npm run audit:layout` (full) | exit 0: 1858 states, 0 failures (2026-12-20, merged into `main`; was 150) |
| `npm run audit:theme` (full) | exit 0: 42 of 42 runs clean (2026-12-20, merged into `main`; was 34 of 42 failing) |

## What is next

Owner order `AL-6` (2026-12-22); no beta (`AL-4`). Release is "ready" by the four lines in `AL-5`.

1. **Owner tries the review build** (installer built from the merged code). Flop verdicts checked per hand (`docs/plans/2026-12-22-flop-verdicts.md`): top action loses 0.14% pot on average; one "far" in five is in fact fine, so the word stays "far", not "mistake". Smoke pass found and fixed bug 61 (answers to deep all-ins).
2. **Multiway in Review** (`docs/plans/2026-12-22-multiway-review-slice.md`): built and checked on one three-way hand in the browser; the owner's review is next. Facing one raise and earlier all-ins are covered since 2026-12-22 (branch `feat/multiway-facing-raise`). Not covered: a second raise on a street, editing or saving player types. Options and equity use the chosen types; hands with shown cards keep the assumed-range panel.
3. **Wider flop trees**, then **speed**, then **explanations** (teacher slices 1 to 3 done; home greeting, leak map and Learn lines not covered).
4. Also open: retire the preflop formula anchors; load the ladder on demand (BUG_INBOX 59, deferred); preflop realization (bug 67; first measurement in `SOLVER_PLAN.md` §3d).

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
