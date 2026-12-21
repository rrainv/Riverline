# Step 1: multiway and limped pots, the opponent-assumption engine (design, 2026-12-22)

**After this step the owner can:** open any hand with two or more opponents, limps and iso-raises included, and get, for each of their decisions, the expected value of every option against opponents they describe (calling station, limper, nit, maniac, or custom stats), with the assumption named on screen and the sampling error shown. Heads-up spots keep using the solver.

## Why not a solver
There is no unique equilibrium with three or more players, tree size explodes, and the opponents in low and middle games are not playing an equilibrium anyway. What helps a player there is the best response to what the table actually does. That is cheap to compute, works with any number of opponents and on weak hardware, and fits the honesty rules: "an assumption about an opponent, labelled and changeable".

## What exists
`weighted-equity.ts` (exact multiway equity against ranges), `calculateEquityExact` and Monte Carlo equity (`multiway-honest.ts` uses them), the 7-card evaluator, the 169x169 preflop equity table, `pool-adjust.ts` (a crude frequency shift), `computeMultiwayFixedResponseBetEv` (one street, one continue probability, no hands). None of it is wired to Review.

## Model
1. **Opponent archetype** = a small set of numbers a player knows from a HUD, not a strategy table:
   - preflop: share of hands played (VPIP), share raised (PFR), limp share, fold to an iso-raise by size;
   - postflop: continue share against a bet (by street, optionally by bet size), bet-when-checked-to share, raise share, how much of the continuing range is bluffing or drawing.
   Presets: calling station, limper, nit, regular, maniac. Every number is editable; the screen lists them.
2. **Strength order.** An opponent's hand is ranked on the current board (made hand plus draws, by equity against a random hand, computed once per board and street). A policy says "continue with the top X% of that order", "bet with the top Y% plus a share of the next band", so the same stats behave sensibly on any board.
3. **Hero's options** on the current street: fold, call or check, and bets or raises at the same size menu the solver uses (`golden_v2`), plus the size the user actually played.
4. **EV by sampling**: draw opponents' hands from their preflop-implied ranges (card removal respected), apply each opponent's policy to the action, run out the remaining cards, settle pots and side pots exactly (the engine already does this), average. Fixed seed, reported standard error. Remaining streets use a simple stated rule for hero (give up with weak hands, continue with strong), shown as part of the assumption.
5. **Preflop limp and iso decisions**: EV of an iso-raise size against the limpers' stated fold-to-size, with the called cases valued by sampled multiway equity times a realization constant per position, the same constants as the preflop solver. The solver's limp-free trees stay as they are.
6. **Output** for a decision: per option EV in bb with standard error, the best option, the option the user played, the assumptions used, tier `Estimated` always. No "mistake" wording: wording rules as in the Review baseline.

## Checks that decide "done"
- Hand-worked cases: a heads-up river bet against a station who calls every pair or better; a three-way flop with a known equity split; a limper who folds to a 4 bb iso with a stated rate. Values match a hand calculation within the standard error.
- Against a single opponent with a solver-like policy the engine's best action matches the exact solver's on at least 90% of a small set of river spots.
- The answer changes in the expected direction when an opponent parameter changes (a station makes bluffs worse and thin value better).
- Same seed gives the same numbers; 20,000 samples finish in under 2 s on this laptop for a three-way flop; the rate is reported for a 4-core machine.

## Slices
1.1 policy model, strength order, sampling EV for one street (pure TypeScript in `engine/`); 1.2 settlement for 3 to 6 players and side pots, preflop iso EV; 1.3 Review: when a hand has more than one opponent at a decision, show these EVs (replacing "unavailable"); 1.4 a small panel to edit opponent stats and a preset picker; 1.5 the Spot Sandbox and Solver room entry points.

## Out of scope for now
Learning opponent tendencies from the user's recorded hands (idea), ICM-adjusted EV, multiway equilibrium.

## Questions for the owner
1. Which archetypes first, and are the five presets right? Recommendation: station, limper, nit, regular, maniac, with the numbers visible and editable.
2. Hero's rule for later streets in the sampling: "continue with top 40% of own hands" style (simple, stated) or hero plays what the user actually did? Recommendation: stated simple rule, and a toggle for "what I actually did".
3. A yes for new engine files in `engine/` (additive).
