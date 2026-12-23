# State

A snapshot, not a log: what is true now and what is next. Keep it under about 8 KB; when something is finished, replace its line instead of appending. History up to 2026-12-20 is in `docs/archive/STATE_HISTORY_2026-11-14_to_2026-12-20.md`.

**Last updated:** 2026-12-23 (night run, `AL-10`). Tags publish pre-release audit builds; installed copies are offered v0.3.3, the latest stable. No public release yet.

## What is true now

**Product.** Desktop app (Tauri, Windows only) and a browser build. Nine rooms: Home, Play, Solver (with Equity), Review (with Record a hand), Nights, Learn, Settings. Three languages (EN, RU, HE with RTL), seven themes. Everything is local; no accounts.

**Recent waves (merged unless said):**
- Stable update channel (`AK-17`, `docs/RELEASING.md`): tags publish pre-release audit builds; `npm run release:promote` makes one the stable build installed copies update to. v0.3.3 is the current stable.
- Feature tours (`AK-19`): the guided tour is a runner for short tours you do yourself (a step waits for the real action). Five tours: Deal a hand, Solve a spot, Record and Review, Equity with ranges, Run a game night. Started from Show me, the top-bar Help button, the palette or Learn's Guides; the welcome tour is 7 steps and ends in a tour chooser. Never-opened rooms and sub-tabs carry a dot on fresh installs (Settings, Teacher, to turn off).
- **Night run (2026-12-23, `AL-9` to `AL-27`).** A hand can be told in plain words in three languages, with your own cards in the sentence; a line that cannot be read stays with its reason. Review says what each action is worth and solves show progress and time left; the Solver room and Review give one answer. Saved library finds the hands worth a look; missed drills return on Home after 1, 3 and 7 days. Main screens fit a laptop (bug 74 for the rest). Russian says «вы» everywhere; leftover English was translated. Daily spot at Home's centre (60 spots). Ideas for later: `docs/FUTURE.md`.
- Review solver baselines (`AL-1`, `AL-2`, plan `docs/plans/2026-12-21-wiring-slice.md`): each recorded hero decision shows where the played action sits in a baseline mix for the exact hand. Preflop from the anchors; flop from the neural flop solve; turn and river from the exact solvers, with ranges narrowed street by street from the preflop anchors. Heads-up pots, desktop only for the flop. Always Estimated. Opening a hand solves it in the background and each street is solved once (tried in the desktop app). The model ships in the installer. Not yet: rake, fallback hints.
- **Teacher (2026-12-22, v0.3.2):** one judge (`engine/narrative/judge.ts`, `docs/plans/2026-12-22-teacher-judge-design.md`) keeps drill, duel and Review quiet on easy preflop decisions; otherwise it says which hand of that kind and which seat changes the answer, and names your hand after the flop. "Why this action?" compares the play with the baseline. Drills grade against the solved preflop tables. The owner has not yet tried it; table oddities are bug 67.
- **Preflop solver (2026-12-22):** `preflop.rs` solves 2, 3, 6 and 8 handed trees, three formats, 10 to 200 bb (150 trees, about a minute to regenerate); the app reads them (`engine/personal-strategy/data/`), adjusting by price for other open sizes. They pass all 1,743 obvious decisions (the formula anchors fail 91); the formulas differ from them on 23.7% of decisions. Realization by hand class is this project's assumption, not a measurement (the closed-loop check, design step 2.4, is not run). Blunder benchmark tooling and a multiway engine (`engine/multiway/`, nothing on screen) are committed. Merged to `main` and pushed 2026-12-22 (no new tag or release).
- Structure and speed (2026-12-22, `chore/speed-and-structure`): the four largest screens are split into a state file and panel files; `.test.ts` runs in Node, component tests in jsdom; the CI audits run as six parallel jobs; the engine is marked side-effect free (`package.json`), which keeps the 5 MB preflop table out of both background workers (dist 19 MB to 8 MB). Next largest files: `trainingStore.ts`, `eventLog.ts`, `equityStore.ts`.
- Test evening (v0.3.3): 800 random hands through the app's own code; what it found is fixed except bug 69.
- Tooling (2026-12-20): Vite 8, Vitest 5, Preact 11, TypeScript 7; oxlint and knip are gates. Decisions review: `docs/DECISIONS_REVIEW_2026-12-20.md`.

**Solver.** `docs/SOLVER_PLAN.md` holds every number. Turn and river are solved exactly, the flop with a two-part neural network at the turn (`AL-27`, 13.5 MB). Turn bet sizes were compared with an independent solver on 12 turns: ours gives up 0.002 to 0.179% of the pot. Flop answers on eleven realistic, exactly solved spots give up 0.12% of the pot on average, 0.10% at the first decision. Speed on the owner's machine: flop about 8 s, turn a few seconds to 24 s, river under 1 s.

## Gates (last full runs)

| Gate | Result |
|---|---|
| `npm run typecheck`, `lint`, `knip`, `check:raw`, `check:copy` | exit 0 (2026-12-22, `feat/home-daily-spot`) |
| `npm test` | 141 files, 580 tests passed (2026-12-22, same branch; one run had one unidentified failure) |
| `npm run golden` | 5 tests passed (2026-12-22) |
| `npm run audit:layout` (full) | 1858 states, 0 failures (2026-12-22, before the multiway branch was added) |
| `npm run audit:theme` (full) | 42 of 42 runs clean (2026-12-22, same build) |
| `node tools/cross-check-solver.mjs` | all passed, benchmark 16/16 (2026-12-22); `cargo test` not rerun since 2026-12-20 |

## What is next

Owner order `AL-6` (2026-12-22); no beta (`AL-4`). Release is "ready" by the four lines in `AL-5`.

1. Unattended (`AL-8`): playing a whole hand against the solver. The owner uses the app and reports annoyances; small screens need a sizing pass.
2. **Multiway in Review** (`docs/plans/2026-12-22-multiway-review-slice.md`): bets, one raise, earlier all-ins and your own raises are priced. Not covered: a second raise on a street, editing or saving player types.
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
