# Slice: Solver verdicts in Review (heads-up hands first)

**After this slice the owner can:** open a recorded heads-up hand in Review and, for each of their decisions, see what the solver baseline would do given the ranges the earlier actions imply, how their action compares, the tier badge, and, where no solver answer is possible, a fallback answer with a hint on how to get a better one.

**Budget:** about 4 working sessions (estimate, not measured). Stop and show what exists when spent.

## Why this first
Review, the walkthrough and drills do not call the solver today. Review verdicts come from equity and price facts only, and `batchAudit.ts` counts "unavailable flops". Two things found while planning:
1. `solve_flop_neural_native` and `inspect_native_flop_node` exist in Rust (`src-tauri/src/solver_commands.rs`) but **no TypeScript calls them**. The neural flop is not reachable from any screen.
2. Outside the 17 EQR-solved spots, preflop anchors are **built by formula** from a hand-strength score with hand-set thresholds (`buildPreflopAnchorRow`, `preflop-pack.ts`). Every verdict that starts from them is Estimated at best, and says so.

## What is in
- **Screen:** Review, Decision panel. A "Solver baseline" section per hero decision: action mix for the actual hand, the chosen action, the gap, tier badge, derivation line (authored, interpolated, mapped, solved), and one hint line when the answer is weak. Follows the existing decision panel; no new layout.
- **Kit components:** `Panel`, `Chip` (tier), the existing mix bar. **Added or changed:** none. If the mix bar does not fit, I ask before adding anything.
- **Order of work, each step shows something:**
  1. **Preflop verdict.** `queryMultidimensionalPreflop` (exists) drives the hero's preflop decisions. No engine change. Shows the anchor mix, derivation, and the nearest-solved note when a spot has limpers or no anchor.
  2. **Range tracker (new, pure TypeScript in `engine/`).** Bayes narrowing: reach times the frequency of the action taken, per combo, from preflop anchors then from each solved node. Golden tests from engine routines; a metamorphic test that permuting suits permutes the ranges.
  3. **River and turn verdicts.** Native exact solves (`solve_river_native`, `solve_turn_native`) with the narrowed ranges. Progress, cancel, request ids so stale results are dropped. The user's real bet size is mapped to the nearest solved size, and both are shown.
  4. **Flop verdict.** Bridge `solve_flop_neural_native`, load the C2 model, and show Estimated with the measured error for the spot class. First task here: time a wide-range single-raised-pot flop on this laptop. The gate flops used about 150-combo ranges; real flops use many more, and I have not measured that.
  5. **Fallback ladder.** Any case the slice does not cover (more than two live players, custom size outside the menu, model not loaded, ICM) falls to exact facts, the nearest solved spot and a "what to change" line. No empty screens.
- **Engine calls:** existing `queryMultidimensionalPreflop`, native river and turn solves, `inspectNode`. **New:** the range tracker, an `analyzeDecision` wrapper in `engine-api`, and the flop bridge in `desktopBridge`.
- **Stored data:** none new. Solves are cached in memory only.
- **Messages:** en, ru, he for the section, derivation lines and hints. Terms from `docs/TERMINOLOGY.md`.

## What is out
Multiway strategy, opponent anchors, ICM verdicts, custom-size translation measured error, batch import with ETA, the shipped library, drills fallback (next slice), browser build (Windows desktop only for now).

## Wording
"Mistake" only where an exact price or equity fact earns it. Otherwise: close to the baseline, differs, or far from the baseline. No EV loss number from a heuristic.

## Risks and edge cases
- Ranges are Estimated, so a verdict from an exact river solve is "Exact solve, estimated ranges", never plain Exact. The badge says that once.
- Wide-range flop solves may be too slow or too big. If so the flop step ships the quick tier or an assumed continue range, labelled.
- Recorded hands with unknown villain cards use ranges, never their hole cards (privacy fences and `AGENTS.md` unknown rule).
- Suit relabelling between a stored board and the user's board needs its own test.
- Test fixture: the Record tour's example hand (`f f f r2.5 f c / Kh9s4d / x b4 c`) is heads-up BTN vs BB, so it exercises every step.

## Questions for the owner
1. New engine surface (range tracker, `analyzeDecision`, flop bridge). Recommendation: yes, additive only.
2. The C2 model is 62 MB and is not in the installer. First version: loaded from the models folder like today. Later: a model pack downloaded on demand. Recommendation: folder first, pack in the library slice.
3. Verdict words: three bands (close, differs, far) plus "blunder" only when the exact facts back it. Recommendation: yes.
4. Heads-up only first, everything else to the fallback. Recommendation: yes.

## Done means
- The owner can open the example hand and see a verdict on every hero decision, in the app, at 1920x1080 and 1366x768.
- Gates pass with output pasted (typecheck, test, golden, check:raw, lint, knip, check:copy, audit:layout and audit:theme scoped to review).
- `docs/STATE.md` updated; unmeasured items listed as not run.

## Progress and plan changes (2026-12-21, during the build)

**Done (branch `feat/review-solver-verdicts`):**
1. Preflop verdict (`engine/personal-strategy/preflop-verdict.ts`, Review section `PreflopBaselineSection`). Gates run: typecheck, lint, knip, check:raw, check:copy, golden, full `npm test` (427 passed), `audit:layout --room=review` (88 states, 0 failures), `audit:theme --room=review` (22 runs, 0 failures). Not confirmed: that the audited Review states include a preflop decision; checked by eye in English and Hebrew instead.
2. Range tracker (`engine/range-tracker.ts`) and heads-up preflop ranges at the flop (`engine/personal-strategy/preflop-ranges.ts`): Bayes narrowing per hand class, dead cards removed, hero's own hand kept at a small weight when the baseline never plays it, suit-permutation test, multiway refused. The classification of a spot is shared with the verdict (`classifyPreflopSpot`), so there is one authority.

**Plan changes:**
- **Order.** Turn and river ranges depend on the flop action, which needs a flop strategy. Step 3 is now the flop bridge and flop verdict, step 4 the turn and river verdicts (narrowed by the flop solve), step 5 the fallback ladder.
- **Existing Review solver paths use invented ranges.** The "Solver check" button in `ReviewRoom.tsx` (turn and river decisions) gives both players one fixed 17-class list, always makes hero out of position, forces hero's class into it, and labels the result "GTO". The "solve current street" hand-off sends a fixed out-of-position range plus hero's cards. Both are replaced by solves from the tracked ranges in steps 3 to 5, and the button's wording changes with them.
- Hero's actual hand outside the baseline range is itself shown as a fact ("your hand is outside the baseline range").

**Step 3, part 1 (measured 2026-12-21, this laptop, C2 INT8, `golden_v2`, 150 iterations, `bench_flop_ort --wide`, timing only):** flop solve time does not depend on range width. Flop 1: R=150 combos 45.6 s, R=706 combos 46.7 s. Flop 0: R=149 44.7 s, R=706 46.0 s. The cost is the turn-leaf network calls (about 160,000 rows), not the range. The wide ranges are uncalibrated (rank by a crude score), so this says nothing about accuracy at wide ranges, only time.
**Tree cross-check:** the TypeScript `buildRiverTree` with the `golden_v2` menu gives 57 nodes (pot 12, stack 42) and 33 nodes (pot 18, stack 18), the same counts the Rust trees had in the gate run (`engine/solver/baseline-path.test.ts`).
**Built:** `engine/solver/baseline-path.ts` (follows recorded actions down a solved tree, maps odd sizes to the nearest tree size and says so, reads one combo's mix and bands it), `engine/solver/abstractions.ts` (the `golden_v2` menu), `engine/baseline-band.ts` (one set of band thresholds for every street).
**Open (needs the owner):** how the app learns what the loaded model covers. See the report.

**Step 3, part 2 (built):** sidecar manifest in `onnx_slot.rs` (the owner chose a written manifest, option 1); flop bridge and judge in `src/engine-api/flop-baseline.ts`; controller `src/domain/review/flopBaseline.ts`; Review section `FlopBaselineSection` (user-started, about a minute); a Rust test (`request_guard::flop_contract_tests`) proves a request built in TypeScript deserializes and passes the guard.
**Found while checking the model's safety flags (first time they were active):** on the gate flops, 0.1 to 1.9% of leaf rows score above the OOD threshold and about 18% of leaf evaluations (582 of 3,280 on flop 0) fall outside the trained box. For pot 12 and stack 42 the cause is two tree leaves where a pot-sized raise is called with 3 bb left behind a 90 bb pot (SPR 0.033, trained minimum 0.071). The gate regrets included those leaves. The Rust `trust` field counts any such leaf as out of distribution, which would flag every solve, so Review shows the share as a plain fact instead of acting on the flag. Candidate fix, not done: snap raises that leave less than the trained minimum SPR to all-in in the flop tree, then re-run the ten-flop gate.
**Not wired yet:** a cancel for the native flop solve (none exists for the neural command), rake (solved rake-free), turn and river verdicts, the fallback ladder text, the browser build (shows the desktop-only message).

**Step 4 (built): turn and river verdicts.** `src/engine-api/street-baseline.ts` gives one interface over the neural flop solve and the exact turn and river solves, a judge (frequency band, and the EV gap to the best action when the exact solver reports EVs), and range narrowing along each street (every recorded action multiplies its actor's reach by the solver's frequency of that action; refuses rather than guesses). `src/domain/review/streetBaseline.ts` extracts the facts of each street from the recorded hand, walks the streets up to the judged decision and keeps hero's own hand in hero's range at a small weight when a narrowing step would drop it (and says on which street). Turn and river solves use the `golden_v2` menu on both streets and `all_rivers` sampling. The Review section is now `StreetBaselineSection` for flop, turn and river; the browser build still needs the desktop app (the flop solve is native only).
**Not measured:** turn and river solve time through the app path (the earlier datagen run, 2026-12-18, gave about 3.3 s per `golden_v2` turn spot at 100 iterations on this laptop, not re-run); the full path with a real model in the Tauri app.
**Not done:** the existing "Solver check" button on turn and river decisions still uses the fixed 17-class ranges and is to be removed once the owner has seen the new section work; cancel for the native flop solve; rake; cached solves across decisions of one hand (each decision re-solves the earlier streets).

**Step 5 (partly): the old Review "Solver check" is removed** (fixed 17-class ranges, hero always out of position, labelled "GTO"). Still using invented ranges and to be given the tracked ranges in a later slice: Review's "Solve this street in DCFR" hand-off and the Hand room's "Solver check" (`handleCheckGto`); both open the Solver room where the ranges can be edited.

## Release prep for the solver beta (2026-12-21)
- **Cancel and progress:** the Review baseline section shows which street is being solved, elapsed seconds and a Cancel button (the native flop solve already stopped on `cancel_native_solve`; now wired). Cancel goes back to idle.
- **Bundled model lookup:** the app looks in a `models` folder inside the installer (`get_bundled_models_dir`, verbatim path prefix stripped) before the user's models folder. Whether and how the model goes into the installer is the owner's decision (the repository and releases are public).
- **Found and fixed (BUG_INBOX 53): ICM paid a busted player nothing.** In `pushfold.rs` a seat at exactly zero was valued at 0 instead of the prize for its finishing place. Wrong for 3-handed SNGs, heads-up for the title and final tables (the bubble was fine). Checked against a hand calculation and an independent Python computation (`tools/icm_exact.py` plus the 169x169 equity table): equal 10 bb, prizes 50/30/20, bubble factor about 1.07 and about 41% of hands clearing the break-even equity against a 100% shove. Before: both shovers 100%, the big blind calling TT+ only, bubble factors near 3.3. After: bubble factors 1.07 to 1.29, button 25.2%, small blind 65.0%, big blind calling 6.0 to 23.7%.
- **Push/fold timing (measured, this laptop, release build, median of 3, `pushfold_bench`):** heads-up chip EV 63 to 68 ms; 3-max 2.0 to 2.3 ms; 6-max chip EV 17 ms; 6-max ICM bubble 18 ms; 9-max ICM 60 ms; 6-max satellite (3 equal prizes) 15 ms. The plan target was under 300 ms. Reported exploitability at most 0.0007 (bb or % of pool). Not checked: any configuration other than the 3-handed one against an independent oracle.
- **Flop tree snap:** a bet or raise that, once called, leaves less than 1/14 of stack behind the pot (the model's trained minimum SPR) becomes an all-in in the flop tree (`minLeafSpr`, Rust `build_street_tree_min_spr`, TypeScript `GOLDEN_V2_FLOP_MENU`; turn and river trees unchanged). Pot 12 / stack 42: 51 nodes in both languages (was 57). Out-of-box leaf evaluations on flop 0: 0 (was 582 of 3,280), solve 33.9 s (was 45 s). The ten-flop gate is being re-run on this tree (`data/gate_c2b/`).
- **Installer check (2026-12-21, local `cargo tauri build --bundles nsis`, updater signing off, version still 0.3.0):** `Riverline_0.3.0_x64-setup.exe` is 66,287,588 bytes (63.22 MiB); the v0.3.0 release installer was 8,076,798 bytes. The generated `installer.nsi` installs `$INSTDIR\models\C2_student_1536x6_int8.onnx` and `C2_student_1536x6.manifest.json` and removes them on uninstall; `$INSTDIR` is where Tauri resolves the resource directory, which is where `get_bundled_models_dir` looks. Not done: installing it and loading the model in the running app. The Tauri CLI (`cargo install tauri-cli`, v2.13.1) was installed on this PC as a developer tool.
