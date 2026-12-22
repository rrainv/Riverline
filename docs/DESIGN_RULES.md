# Layout and finish rules

The owner's rules for every screen, gathered from review rounds on Home, Play and Nights (2026-12-22). `docs/handoff/04_DESIGN_SPEC.md` still governs tokens, motion and components. Home and the Play hub are the references: when in doubt, copy what they do.

Check each screen against this list on a screenshot, at 1920×1032 and 1366×728, before showing it.

## Shape

1. **No pancakes.** No panel or button much wider than its content. A single-column screen is at most 880 px wide; a tile is at most about 3 : 1.
2. **No stretching to fill.** A panel is as tall as its content. A region with nothing to say shrinks.
3. **Side by side before stacked** when there is width for two things.
4. **Sits together.** A short screen is centred as one block, not scattered or pinned to the top.

## Content

5. **No empty pre-input screen.** Before the user acts, show what they will get: the opponents, a preview, the record, or why it is empty and one button that fixes that.
6. **Useful over decorative.** Show the real thing (cards, chart, opponents). Use faded abstract art only where there is nothing concrete.
7. **No clutter.** One row of controls in view; the rest behind a setup control. One primary button. One line of explanation.

## Finish

8. **One surface.** Dark gradient, brighter edge, deep shadow (`kit/mode-tile`). No flat fills.
9. **Depth inside.** Pictures sit in a sunk, outlined tray.
10. **Motion as Home:** hover light, small lift, arrow nudge.

## How to propose a visual change

Start from the reference screen the owner likes. Prototype one tile or screen in the app and show it before building the rest.
