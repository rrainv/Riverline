# Decisions review (2026-12-20)

**Answered 2026-12-20: the owner's calls are recorded in `DECISIONS.md` section AK.** This file stays as the record of the review.

The owner asked to re-evaluate every decision because a lot has changed. This walks through `DECISIONS.md` section by section and says, for each entry, whether it still holds, drifted from what the app does, or is stale. **Nothing here changes a decision.** Mark the "Your call" column (keep / change to … / drop); the agreed changes are then appended to `DECISIONS.md` as one new section (the log is append-only).

Status words used here: **Holds** (true in the app and still right), **Drifted** (the app no longer matches it), **Stale** (the reason no longer applies), **Done** (a proposal or question that has been settled by building it), **Open** (still needs the owner).

Facts this review relies on: Windows-only desktop app plus browser build; no public release yet (GitHub releases are the owner's audit builds); solver unfinished and allowed to be; coding is done by Claude sessions, not Gemini; the dock shows Home, Play, Solver, Review, Nights, Learn (Settings in the top bar).

---

## 1. Project shape (A1)

| # | Decision | Now | Recommendation | Your call |
|---|---|---|---|---|
| A1.1 | New clean repo, old one kept read-only | Holds | Keep. | |
| A1.2 | Clean-room TS engine, port only with tests | Holds for `engine/`. **But** there are now two solver engines (TS `engine/solver/*.ts`, about 5,600 lines, and Rust `crates/riverline-solver`). Today's audit found they had drifted (the DCFR averaging fix reached Rust on Dec 18 but not TS or the shipped WASM; fixed today). | Keep A1.2, and add: Rust is the one solver authority; the TS solver shrinks to what the browser build needs until WASM covers it (see §9, D-new-2). | |
| A1.3 | Learning is the core | Holds, refined by `AMD-1` (dual-entry loop). | Keep. Add that the core loop is **record → review → drill**; everything else is a support mode (see §9, D-new-4). | |
| A1.4 | Free for everything local | Holds. | Keep. | |
| A1.5 | Community first; legal docs before sharing outside the circle | Holds. Friends are inside the circle. | Keep. Friends beta needs only the in-app 18+/RTA notice and the licences page, which exist. | |
| A1.6 | No real-time assistance | Holds. | Keep. | |
| A1.7 | Name stays Riverline | Holds; trademark/domain never checked. | Keep; check before any public release. | |
| A1.8 | Gemini is primary coder and repo manager | **Stale.** Claude sessions (and Antigravity) do the coding. | Replace with: "Whichever coding agent the owner runs follows `AGENTS.md`; no model is named." | |
| A1.9 | Fewer approvals; 75% polish on non-signature screens; no emergency patches | Holds. | Keep. Note the emergency-patch exceptions apply from the friends beta on. | |
| A1.10 | Accept when broadly right; log small fixes | Holds. | Keep. | |

## 2. Product pillars (A2)

| # | Decision | Now | Recommendation | Your call |
|---|---|---|---|---|
| A2.1 | Personal strategy: plan vs play vs baseline kept apart | Holds (Solver room, Leak map). | Keep. | |
| A2.2 | Teacher learns habits from in-app data | Partly: Home and Review surface leaks; no cross-mode habit model. | Keep as direction; not a friends-beta item. | |
| A2.3 | Teacher is blunt about real mistakes | Holds (`teacherVoice` setting, S3 rule). | Keep. | |
| A2.4 | Manual matrix painter (yours / baseline / unknown) | Holds. | Keep. | |
| A2.5–A2.6 | Equity by rows; Layout B dropped | Holds. Equity now lives inside the Solver room. | Keep. | |
| A2.7 | "Players left to act" as a first-class fact | Partly shown. | Keep. | |
| A2.8 | Training: quick drill, full hand, heads-up duel | Holds and grew (Orbit, Gauntlet, warm-up, scenarios, push/fold). | Keep, but see D-new-4: too many modes compete for attention. | |
| A2.9 | One hand format for all hands | Holds. | Keep. | |
| A2.10 | Review opens with the result, then decisions vs luck | Holds. | Keep. | |
| A2.11 | Game night records, does not play | **Drifted**: the Dealer view now runs a live hand (blinds, actions, pot) for the table. It does not play *for* anyone, so it is still recording. | Amend: "records, including a dealer-assist view; never plays or advises". | |
| A2.12 | Stickers, XP and achievements stay, tied to real study | Not built (no XP system in the app). | Decide: keep as a later idea, or drop. Recommendation: move to `IDEA_BANK`; it is not part of the core loop. | |
| A2.13 | Home offers only with a reason from your data | Holds (offers removed when no data). | Keep. | |
| A2.14 | Onboarding: short diagnostic first | **Drifted**: onboarding is now the Lamp walkthrough (tour), not a diagnostic. | Decide: keep the tour as onboarding and drop the diagnostic, or add a 2-minute diagnostic after the tour. Recommendation: tour only for the friends beta. | |
| A2.15 | Social and accounts later | Holds. | Keep. | |
| A2.16 | "Alive": sound, motion, colour | Holds (foley `AG-1`, motion tokens). | Keep. | |
| A2.17 | Estimates allowed if labelled | Holds. | Keep. | |

## 3. Shell, character, look (A3)

| # | Decision | Now | Recommendation | Your call |
|---|---|---|---|---|
| A3.1 | Floating dock with eight rooms (Home, Training, Strategy, Hand, Equity, Review, Nights, Learn) | **Drifted**: six dock rooms (Home, Play, Solver, Review, Nights, Learn); Equity folded into Solver, Hand into Review. | Record the current set as the decision. | |
| A3.2 | Collapsed rail shows icons | Holds. | Keep. | |
| A3.3 | Home is the "coach" layout | Drifted toward a "card room" Home (felt, warm-up, progress wing). | Record the current Home as the decision, or ask for the coach layout back. | |
| A3.4 | Table as a menu in Training | Holds (Play lobby seats). | Keep. | |
| A3.5 | The Lamp, eight moods, stern stays | Holds. | Keep. | |
| A3.6 | Abstract bot marks, no stars | Holds. | Keep. | |
| A3.7–A3.9 | Identity; no dead space; no duplicates; one primary | Holds as rules; audits enforce part of it. | Keep. | |
| A3.10 | Daylight is a real theme | Holds (7 themes). | Keep. | |
| A3.11 | Settings customisation locked, no cuts | Holds. | Keep. | |
| A3.12 | Placeholders only in mockups | Holds. | Keep. | |
| A3.13 | Clean design canvas | Stale (mockups are archived). | Drop. | |

## 4. Interaction and motion (A4)

All twelve (fold animation, showdown outline, mix bar wipe, table pacing, rim clearance, duel sizing, typing speed, plan builder drag, recorder shorthand, chip vs card animation weight, no jitter, 60 fps transform/opacity) **hold** and are built. Recommendation: keep all. One note: A4.6 duel prices "only on hover" was later complemented by the persistent selected-size line; that is consistent.

| Your call on A4 as a block | |
|---|---|

## 5. Hard nos (B)

| # | Hard no | Now | Recommendation | Your call |
|---|---|---|---|---|
| B1 | Equity Layout B | Holds. | Keep. | |
| B2 | Fake authority (GTO says, mastery, heuristic EV loss…) | Holds; `AH-2` replaced GTO wording. Watch: the training full-hand mode shows "EV loss" against a solver on a small bet menu; that is a solver figure, labelled within the bet menu. | Keep. | |
| B3–B4 | Streaks, urgency, casino styling | Holds. | Keep. | |
| B5 | Real-time assistance, real money | Holds. | Keep. | |
| B6 | Poker maths in UI; a second engine | **Partly broken**: two solver engines (TS and Rust). | Keep; resolve with D-new-2. | |
| B7 | No solver or LLM at runtime | **Stale wording**: amended by `G1b` and `AMD-3` (local solver allowed, LLM still banned). | Rewrite B7 to the amended form so nobody reads the old text. | |
| B8–B10 | Old code, source-shape tests, unknown-as-fold | Holds. | Keep. | |
| B11 | Synthesized sounds | Holds (`AG-1` recorded foley). | Keep. | |
| B12 | Playful mascot, star marks | Holds. | Keep. | |
| B13 | Phone-first | Holds; tablet dealer view exists. | Keep; Windows-only desktop is fine for now (owner, 2026-12-20). | |
| B14 | Auto-changing the user's plan | Holds. | Keep. | |
| B15 | Cloud early | Holds. | Keep. | |
| B16 | Dashes, "Selected", "heuristic" in copy | Holds (`check:copy`). | Keep. | |
| B17 | Cutting dock, table menu, XP, Lamp moods | Mostly holds; XP was never built (see A2.12). | Keep, minus XP if you drop A2.12. | |
| B18 | Emergency patches; ticket per bug | Holds. | Keep. | |
| B19 | "Felt and flat" illustration; horizontal action path | Holds. | Keep. | |
| B20 | Paying before free options; copyleft; unlicensed data | Holds; AWS spend ($100) and Colab units were owner-approved. | Keep. | |

## 6. Carried decisions (C)

| # | Decision | Now | Recommendation | Your call |
|---|---|---|---|---|
| C1 | Fact tiers Exact / Verified / Estimated / Unavailable | Holds. | Keep. | |
| C2 | Frequency stats only from dealt hands; "watching" below threshold | Holds (threshold 20 hands). | Keep; this also settles F1 (see below). | |
| C3 | Select then confirm | Holds. | Keep. | |
| C4 | Accent means action, never approval | Holds. | Keep. | |
| C5–C7 | No nested interactives; keyboard; bundled fonts; logical CSS; templates | Holds. **But** about 1,090 inline `loc(en, ru, he)` calls bypass the catalogue; they are templates, not concatenation, so C7 holds, but there are two translation systems. | Keep; finish the move to one catalogue (code-health work). | |
| C8 | RU/HE terminology rules | Holds. | Keep. | |
| C9 | Money or big blinds; owner's game uses ₪1 BB | Holds. | Keep. | |
| C10 | Names (Game, Table rules, Game night) | Partly drifted: rooms renamed (Play, Solver). | Refresh the names table in `TERMINOLOGY.md`. | |
| C11 | Game night ledger rules | Holds. | Keep. | |
| C12 | Bots show playstyle; see only their seat | Holds. | Keep. | |
| C13 | Orbit carries stacks | Holds. | Keep. | |
| C14 | Empty states with one action | Holds. | Keep. | |
| C15 | Illustration style | Holds. | Keep. | |
| C16 | Data safety (persistent storage, export, type-to-confirm delete) | Holds. | Keep. | |
| C17 | Sourcing policy | Holds. | Keep. | |
| C18 | Engine invariants | Holds. | Keep. | |
| C19 | Mockup hygiene rules | Stale (no new mockups). | Drop; the audits carry these. | |
| C20 | Mockups at 1920×1080 | Stale. | Drop; test sizes live in `AGENTS.md` §9. | |

## 7. Superseded (D)

S1–S11 stay as history. **S9 and S10** (Gemini as the one owner of the repo) are themselves stale now; see A1.8.

## 8. Proposals (E) and open questions (F)

| # | Item | Now | Recommendation | Your call |
|---|---|---|---|---|
| E1 | Stack | Locked (I). Tooling moved on 2026-12-20: Vite 8, Vitest 5, Preact 11, TypeScript 7, oxlint, knip. | Record the versions; same stack. | |
| E2–E4 | Worker API; event log; gates | Done. Gates grew: lint, knip, copy check, solver benchmark. | Mark done. | |
| E5 | Paper theme | Done. | Mark done. | |
| E6 | System theme, table theme, print, sepia | Not built. | Move to `IDEA_BANK`. | |
| E7 | Equity expansions | Mostly done (range rows, Can I call, runouts). | Mark done; leftovers to `IDEA_BANK`. | |
| E8 | Street ribbon across rooms | Not built. | Keep as idea. | |
| E9 | Friday loop as a guided path | Partly (tour; Nights → Hand → Review bridges). | Fold into D-new-4. | |
| E10–E11 | "What were you thinking?"; opponent range in Review | Done. | Mark done. | |
| E12 | Plan builder instead of leak scan | Done (plan builder). | Mark done; see F4. | |
| E13 | Game night defaults to chips | Done (`S` section). | Mark done. | |
| E14 | RTA warning in About | Done. | Mark done. | |
| E15–E16 | Gemini idea list; motion ideas | Several built (receipt, commitment clock, warm-up); rest in `IDEA_BANK`. | Mark as tracked in `IDEA_BANK`. | |
| E17 | Grey disabled buttons | Check in app. | Decide on sight. | |
| E18 | Founding session plan | Stale. | Drop. | |
| E19 | Level chip | Not built. | Follows A2.12. | |
| F1 | Evidence gate rule | Settled as 20 hands (Q, C2). | Close, or ask for the interval rule. | |
| F2 | Game night units | Settled (chips default, ₪ preset). | Close. | |
| F3 | Open source or closed | Open. | Decide before friends get the source or a public release; nothing forces it now. | |
| F4 | Leak scan vs plan builder | Settled (plan builder). | Close. | |
| F5 | Spaced repetition | Not built. | Keep fixed intervals when built. | |
| F6 | Desktop wrapper | Settled: Tauri, Windows only (owner, 2026-12-20). | Close. Mac friends use the browser build. | |
| F7 | Number of Fable sessions | Stale. | Drop. | |
| F8 | First slice after Equity | Done. | Close. | |
| F9 | Components and audits | Settled. | Close. | |
| F10 | Georgia heading font | Check if Settings still offers it. | Decide on sight. | |
| F11 | Paper shipped | Done. | Close. | |
| F12 | Canvas size | Settled by the kit. | Close. | |
| F13 | Whose-turn visuals | Built; never formally accepted. | Accept or list changes after the friends night. | |
| F14 | Option tickets everywhere | Holds. | Close. | |
| F15 | When sound comes | Done (`AG-1`). | Close; listening pass still open. | |
| F16 | Legal reading (Israel, Russia, name) | Open. | Needed before a public release, not for friends. | |
| F17 | Old app data | Open. | Export for safekeeping; no migration. | |

## 9. Later sections (I to AH)

Sections I to AH record implementation decisions slice by slice. All hold as written, with these exceptions:

| # | Entry | Now | Recommendation | Your call |
|---|---|---|---|---|
| I (branch policy) | Keep `main` green on every gate from day one | **Drifted**: `audit:layout` and `audit:theme` have failed on `main` for weeks; the CI workflow has not run since 2026-12-11 although branches were pushed. | Make CI run again (check the repository's Actions settings) and get both audits to exit 0 before v0.3.0. | |
| AA (bundle) | 8-chunk split with named sizes | Changed by Vite 8 (Rolldown): largest chunk now `domain-core` 525 kB. | Record new sizes; no action unless startup slows. | |
| AD (deferred) | Turn 48-card speed in Rust/WASM; preflop EQR solver | Rust turn exists natively; WASM still river-only. Preflop EQR script had a DCFR weighting bug (fixed today; its shipped tables were generated with the old weight). | Regenerate preflop EQR tables with the fix, owner's yes needed because it changes shipped baseline data. | |
| AF-5 | What `.rlm` encryption is for | Open. | Recommendation: integrity only (signature), drop the licensing angle; the models are yours and local. | |
| AF-6 | `tract-onnx` kept as fallback until `ort` passes the flop gate | Holds; the native flop-neural solve is not yet called by the UI. | Keep; remove `tract` once the gate passes. | |
| One slice per session (`AGENTS.md` §7) | | The owner has run whole waves in one session repeatedly (`AH-1` called it a one-off). | Decide: allow "waves" (several slices, one branch, one report) as a normal mode, or keep the rule. | |

## 10. New decisions proposed (from the 2026-12-20 code audit and the external solver audit)

| # | Proposal | Why | Your call |
|---|---|---|---|
| D-new-1 | **Release channel:** releases stay the owner's audit builds until v0.3.0; v0.3.0 is the first build friends get. Tag pushes keep auto-updating installed copies. | Owner, 2026-12-20: no public release yet. | |
| D-new-2 | **One solver authority: Rust.** New solver work lands in Rust only. The TS solver is frozen (bug fixes only) and is retired street by street as WASM exports appear (river already, then turn, then push/fold). | Two engines drifted (DCFR weighting); `AGENTS.md` rule 2. | |
| D-new-3 | **Bet menu ↔ model contract:** a neural flop solve uses the bet menu the model was trained on (`golden_v2`: 33/75/125%, raise cap 1); a custom menu solves without the neural leaf and says so. | The UI presets match neither trained abstraction; the desktop guard would refuse them once the native flop solve is wired. | |
| D-new-4 | **Promote the core loop.** Home and the dock lead with Record → Review → Drill; the other modes (Orbit, Gauntlet, ICM, push/fold, Learn trainers) sit one level down under "More ways to practise". No mode is deleted. | Owner, 2026-12-20: too many features compete; the loop is what only Riverline does. | |
| D-new-5 | **Next AWS datagen waits for the datagen fixes:** suit-symmetric range sampling, joint stack/pot sampling with a realistic SPR mix, smaller shards with a flush on spot interruption, solving only the active combo union. | Measured on the current config: 38% of the 250k spots have effective stacks above 150 bb and 26% above 300 bb; per-combo random dropout breaks suit symmetry, so rivers merge less. | |
| D-new-6 | **Lint and unused-code checks are gates** (`npm run lint` with warnings failing, `npm run knip`). | Added 2026-12-20; caught a crash risk in the Nights dealer view. | |
