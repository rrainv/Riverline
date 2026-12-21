# Wave: feature tours you do, not read

**After this wave the owner can:** open any of five core features, press "Show me", and be walked through it on the real screen with a ready example, doing each step themselves; see a quiet dot on rooms and tabs they have never opened.

**Budget:** about 3–4 days. Checkpoint after the engine and the first two tours (about 1.5 days): stop and show the owner before writing the other three.

## What is true now (measured 2026-12-21, dev build, 1024×768)
- The installed v0.2.35 does **not** have the spotlight walkthrough: it landed in Wave AB (`ff04d75`), after the v0.2.35 tag. The owner has been looking at the older tour.
- The current walkthrough (`src/ui/kit/tour/GuidedTour.tsx`, 10 chapters, 22 steps) finds its anchors: of 18 named anchors only `rail` is missing (the dock is used instead). But 4 steps have no target (centred card), and the Equity, Review, Nights and Settings chapters point at a whole panel, so they read as text over a dim screen.
- No step waits for the user to do anything, no step loads an example, and all copy is inline `loc()` instead of catalogue keys.

## What is in
- **Tour runner (kit, extends `GuidedTour`; no second tour component).** It takes a tour definition instead of the fixed chapter list. Step kinds:
  - *point*: as now.
  - *do*: highlights one control and advances when the room reports the action ("Click Deal"), with "Skip this step".
  - Each tour has an optional `setup` that loads its example.
- **Rooms report actions** through one small domain signal, `emitTourEvent('hand.dealt')`. The runner listens; rooms never import the tour.
- **Five core tours**, 4–6 steps each:
  1. *Deal a hand* (Play): deal, pick an action, read the result, open it in Review.
  2. *Record a hand, then Review it*: the recorder with an example shorthand line, save, open Review, read one decision row and its tier badge.
  3. *Solve a spot* (Solver): load a template, solve, read the strategy and the tier, what "Estimated" means.
  4. *Equity with ranges*: add a range row, set a board, read the table; equity is not EV.
  5. *Run a game night* (Nights): a practice night with example players, a rebuy, settle; discarded at the end.
- **Where tours start (owner, 2026-12-21):**
  - A "Show me" control on each covered room's teacher strip.
  - A Guides list in Learn, plus palette commands ("Tour: Solve a spot").
  - A Help button in the top bar that opens the tour list, with the current room's tours first.
- **The welcome tour shrinks to about 6 steps**: the dock, the two Home doors, search. It ends with a chooser of the five tours.
- **Unvisited marker (new kit pattern, needs the owner's yes):** a small dot on dock rooms and sub-tabs never opened. It clears on first visit and is switched off in Settings. Visits are stored in a separate `localStorage` key `riverline.discovery.v1`: interface state, not study data. No counts, no percentages, no "explored" score.
- **Kit:** `GuidedTour` (changed), `TeacherStrip` (adds a "Show me" slot), `TopBar` (Help button), `FloatingDock` and `AppShell` sub-nav (dot), `Button`. New: `NewDot` (tiny).
- **Engine calls:** none new. Examples go through existing store APIs (solver templates, recorder shorthand, equity requests).
- **Messages:** about 120 per language (en, ru, he). The existing tour's inline `loc()` copy moves into the catalogue at the same time.

## What is out
- Tours for the other features: Duel, Sandbox, ICM and push/fold, Range walk, Multiway, Spot map, Learn trainer, LAN companion. That is a later batch, once the five prove the pattern.
- Video or animated demos, tooltips on every control, progress bars or completion scores (engagement theatre, a hard no).

## Motion
- The spotlight hole moves between targets with `--dur-2` and `--ease-inout`. The card leaves faster than it arrives. Reduced motion jumps with no travel.
- A *do* step that succeeds shows its result at once (keyboard rule).

## Risks and edge cases
- **Tutorial data must not become evidence (`C2`, `AMD-1`).**
  - The Record tour's hand is saved as a labelled example, kept out of Observed Play statistics, and can be deleted in one click.
  - The practice night is discarded.
  - Before building, I will check that existing starter example hands are really excluded from `myPlayAnalytics`. Bug #21 says they once counted.
- **Anchors drift when rooms change** (the room splits are coming). Each tour gets a Vitest test that mounts its room and asserts every anchor and event exists. That is a behaviour test, not a source-shape test.
- **A *do* step can stall** (the user does something else). The card keeps "Skip this step" and "End tour". Leaving the room pauses the tour, and coming back resumes it.
- **Right-to-left:** card placement mirrors (inline-start and inline-end). The audits run on tour states in Hebrew.
- **Existing installs:** without care, every dot would light up for the owner on update (see question 3).

## Owner answers (2026-12-21)
1. Show me: teacher strip, Learn Guides and palette, **and** a top-bar Help button.
2. The Record tour's hand is kept as a labelled example: out of statistics, deletable.
3. Dots light only on fresh installs; installs that finished the welcome tour start with everything visited. Dock rooms and sub-tabs only.
4. Build before v0.3.0.

## Done means
- The owner can run each of the five tours start to finish, in Firefox, at 1920×1080 and 1366×768, in EN, RU and HE.
- `npm run typecheck`, `test`, `golden`, `check:raw`, `lint`, `knip`, `check:copy` pass, plus `audit:layout` and `audit:theme` on the affected rooms (output in the report).
- `docs/STATE.md` updated. `DECISIONS.md` gets one line for the dot pattern and the tutorial-data rule.

## Built (2026-12-21)
- All five tours, Learn Guides, Help, Show me, palette, dots and the 7-step welcome with a chooser.
- Changed from the plan: the Game night tour creates no practice night (the night log is append-only, so a practice night could only be archived, not discarded); it ends on New night instead.
- Not done: audit sweeps of tour states (the audits run with no tour open); the first Deal step's card covers the felt it describes.
