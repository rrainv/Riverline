# Step 2: Rust preflop solver (design, 2026-12-21)

> Superseded in part on 2026-12-23 (`AL-29`): pots with callers and measured pot shares are in `docs/SOLVER_PLAN.md` 3d. The model below is version 1.

**After this step the owner can:** open any preflop spot (open, facing an open, facing a 3-bet or 4-bet, with squeezes) at any stack depth on a dense ladder and get a solved mix for every hand, with the exploitability of the tree and how it was derived; Review and the Spot Map use these instead of formula-built anchors.

## What exists (read from the repo)
17 solved spots, each a four-node two-player subgame (opener vs big blind) in `tools/preflop_eqr_solve.py` with one realization constant per spot; the other anchors are formulas (`buildPreflopAnchorRow`). The exact 169x169 equity table, card-removal conditionals and the hand-class order already live in `pushfold.rs` (`preflop_eq_table`).

## Model (version 1)
- 2 to 9 players in action order, equal stacks, blinds 0.5 / 1, antes (including big-blind ante), rake with a cap applied only when a flop is seen.
- Actions: fold, check, call, raise to a fixed size per level (open, 3-bet, 4-bet, then jam), jam at any level at short stacks; a raise that would commit more than about 45% of the stack becomes a jam. Squeeze size adds one open per caller.
- **At most two players see a flop.** Once a player has called the current bet, players behind may only fold or raise. After a re-raise only the two raisers stay in and everyone else folds without a decision (changed 2026-12-22, bug 57: any looser rule forced somebody to fold a hand they would call with). So there are no cold 4-bets and a flat caller does not answer a squeeze. This removes every multiway pot from the preflop tree; multiway and limped pots belong to step 1 (the assumption-based engine). Limps are off in version 1.
- Terminal values: fold-out pays the pot; two players left share `pot minus rake` in proportion to `equity x realization`, normalized so the pot is conserved (zero-sum before rake). Realization is 1.0 when no stack is behind and `eqrIp` / `eqrOop` otherwise (the constants of the current tables, to be replaced by the closed-loop calibration in step 2d). Since 2026-12-22 realization also depends on the hand class (`hand_realization`, strength 2.0): suited and connected hands realize more, offsuit low ones less, ten-or-higher pairs of cards almost equally. One number per position made the big blind defend almost anything.
- Card removal between two hands uses the exact pairwise conditionals; between more than two hands it is ignored (small).
- Algorithm: vector-form DCFR (alpha 1.5, beta 0, gamma 2) over 169 classes; average strategy; best-response exploitability per player against the others' average strategy, summed.

## Checks that decide "done" for version 1
1. **Anchor:** heads-up, stack 8 bb, jam-or-fold only, no realization, no rake reproduces the exact heads-up push/fold solver (`pushfold.rs`): push and call percentages within 1.5 points.
2. Pot is conserved at every terminal (no rake): payoffs sum to zero.
3. Exploitability of the solved 6-max 100 bb tree reported and below 0.5% of a big blind per hand.
4. Sanity ordering: UTG opens fewer hands than the button; a 3-bet range is narrower than the defend range.
5. Whole ladder regenerates unattended.

## Slices
- **2.1 (this):** tree, DCFR, terminals, best response; anchor test and conservation test; `preflop_solve` example that prints one spot.
- **2.2:** all stack depths, formats (cash, tournament with big-blind ante), rake, 3- to 9-max; generator writing the tables.
- **2.3:** the TypeScript side reads the new tables; the old 17 spots and formulas are removed once the new ones are in use.
- **2.4:** closed-loop realization check against our own flop solver; the owner's reference, when named.

## Out of scope for now
Multiway flops, limps and overlimps (step 1), straddles, ICM-aware tournament preflop, unequal stacks, PKO.

## Finding while planning 2.3 (2026-12-21)
`buildEqrAnchoredPreflopRow`, the only function that turns the 17 old solved spots into answers, is called by no app code (only tests and the TS benchmark). Every preflop answer in the app (`queryMultidimensionalPreflop`: Review verdicts, Playbook, Spot Map, drills) comes from the formula anchors in `buildPreflopAnchorRow`, plus the six-row push/fold table at 15 bb and below. The old solved tables therefore never reached a screen, and slice 2.3 is the first time solver output feeds preflop answers.

## Slice 2.3 plan
- Generator writes straight to `engine/personal-strategy/data/preflop-ladder-v1.json` (one copy); the report script reads it from there.
- `engine/personal-strategy/preflop-ladder.ts`: decodes a config lazily, interpolates between the two nearest solved depths (log-stack), clamps outside the ladder, and returns the named spot by kind, position and raisers.
- `queryMultidimensionalPreflop` asks the ladder first for table sizes 2, 3, 6 and 8 and the spot kinds the ladder holds; everything else (limps, squeezes, 4, 5, 7 and 9-max, pool styles) keeps the formula path and says so (`derivation`). The query and `classifyPreflopSpot` gain the 3-bettor's position and a format.
- Mapping to the app's three-way mix: fold; call or check; raise = every raise size and the jam together.
- The old 17-spot tables, `buildEqrAnchoredPreflopRow`, `tools/preflop_eqr_solve.py` and their exports go once nothing reads them; `PostflopSolverView` gets its realization constants from the ladder.
- Tests: values equal the decoded bytes; interpolation midpoint; clamping; fallbacks; ordering sanity (UTG opens fewer hands than the button; a 3-bet range is narrower than the defend range); the Review verdict on the starter hand now reports a solved derivation.
