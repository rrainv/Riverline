# Slice: Home with two equal front doors (`AK-1`)

**After this slice the owner can:** open Riverline and, from Home, either start playing at once ("Play now") or carry on with their own hands ("Your hands"), with both shown at the same size and weight, and find every other way to practise one click away in the Play lobby.

**Budget:** one slice, about half a day of work plus gates; Home only, no other room changes except one link target.

## Today vs after

```
TODAY (1920 wide)                                  AFTER
+--------+---------------------------+---------+   +--------+--------------------------------------+
| Leak   | Lamp · greeting · line    | Studio  |   | Leak   | Lamp · greeting · line               |
| map    | [ felt oval -> solver ]   | modes:  |   | map    +------------------+-------------------+
|        +-------------+-------------+ Solver  |   |        | PLAY NOW         | YOUR HANDS        |
| This   | Daily spot  | Night card  | Duel    |   | This   | [ felt oval ]    | next step + why   |
| week   | (warm-up)   | or next     | Equity  |   | week   | Daily spot       | [primary button]  |
|        |             | step        | Gauntlet|   |        | Duel · Sandbox   | live night card   |
|        |             |             | Record  |   |        | All ways to play›| All your hands ›  |
+--------+-------------+-------------+---------+   +--------+------------------+-------------------+
```

- The hero (Lamp, greeting, teacher line) stays; the card-room look stays (`AK-2`).
- **Play now** (left door): the felt oval (deals a live hand against the solver, as today), the Daily spot warm-up, two quiet links (Heads-up duel, Spot sandbox) and "All ways to play ›" to the Play lobby.
- **Your hands** (right door): with nothing recorded, "Record a hand" and "Start a game night"; with data, the recommended next step and its reason (review a hand, drill a leak, finish a plan, as `nextSteps` gives today); a live game night shows its card here; "All your hands ›" opens Review.
- The right wing ("Studio modes") goes: its five entries are either in a door (Record a hand, Duel), in the Play lobby (Gauntlet, already there) or in the dock (Solver with Equity). That width goes to the doors.
- The left wing (leak map, this week) stays and still steps aside when there is no data; then the doors take the full width.
- Narrow widths: the doors stack, Play now first.

## What is in
- Kit components used: `Panel`, `Button`, `Chip`, `PlayingCard`, `Lamp` (all existing). **No new kit component, token or visual pattern.**
- Engine calls: none. Stored data: none (reads the existing Home store: `nextSteps`, `nightCard`, leak, weekly).
- Messages: new catalogue keys for door titles, sub-lines and links in en, ru, he. While Home is reworked, its 31 inline `loc()` strings move into the catalogue too (code-health goal: one translation system).
- Tour: `home-hero`, `home-felt` and `home-warmup` anchors move with their elements; tour copy that mentions "Studio modes" (if any) is updated.
- Tests: `HomeRoom.test.tsx` updated for both doors in three states (first visit, returning with data, live night).

## What is out
- Play lobby, Solver, Review layouts (only the links into them). ICM and push/fold stay in the Solver tools (see question 3).
- Any new home data (for example "last hand recorded" as its own line).
- Visual restyle beyond placing existing pieces into two equal tiles.

## Motion
- Built: felt card fidget, daily spot. Missing: none planned; the doors use the existing panel entrance.

## Risks and edge cases
- Duplication: the leak map in the left wing and a "drill this leak" next step in Your hands could say the same thing; Your hands then picks the next step that is not the leak (same rule the night card already uses).
- 1366×768: two doors plus the wing must fit without scrolling; the warm-up may need a compact form there. The layout audit will tell.
- RTL: door order mirrors (Play now on the right in Hebrew), as every other row does.

## Questions for the owner (each with a recommendation)
1. **One primary button per view.** Equal doors, but only one accent-filled button. Recommendation: the accent goes to Your hands' action once you have recorded anything, and to Play now's "Deal a hand" before that. Layout and size stay equal either way.
2. **Daily spot** (the interactive warm-up). Recommendation: inside Play now, under the felt. Alternative: a strip under both doors.
3. **ICM and push/fold.** `AK-1` says niche modes live in the Play lobby; today they are tools inside Solver, next to the other study calculators. Recommendation: leave them in Solver (they are study tools, not games) and record that.
4. **Solver and Equity links on Home.** Removing "Studio modes" leaves them only in the dock. Recommendation: fine; the dock is always visible.

## Done means
- The owner can do the sentence at the top, at 1920×1080 and 1366×768, in all three languages and seven themes.
- Gates pass with zero: typecheck, test, golden, check:raw, lint, knip, check:copy, build, and scoped `audit:layout -- --room=home` and `audit:theme -- --room=home` (output in the report).
- `docs/STATE.md` updated; `DECISIONS.md` gets the answers to the questions above.
