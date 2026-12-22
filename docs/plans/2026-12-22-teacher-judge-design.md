# Teacher judge (design, 2026-12-22)

**After this the owner can:** play and drill with a teacher that stays quiet on easy decisions and, when it speaks, says something about this hand.

## Why
The owner: explanations feel generic, and a 72o fold heads-up gets a speech about pots. Today the duel's after-hand line is chosen by pot size, the sandbox advice by stack depth, and "Why this action?" mostly repeats the frequency bar.

## Approaches
- **A (picked by the owner):** one judge in `engine/narrative/` that every screen asks. It sorts the decision, then picks at most two things to say.
- B: only silence obvious decisions. Quick, but the rest stays generic.
- C: rewrite text screen by screen. Sooner to see, drifts apart again.

## The sort (preflop)
"Pure" means the solved tables take one action at least 95% of the time. Pure alone is not enough: 98% of hands are pure heads-up. **Obvious** means pure, and the hands one rank away (same kind: suited, offsuit or pair) do the same.

Measured at 100 bb: 68% to 87% of hands are obvious by this rule. 72o is obvious in all four spots tried; K5o on the button is not.

| Kind | Rule | What the owner sees |
|---|---|---|
| Obvious, followed | obvious, you took that action | Duel and Review: nothing. Drill: "Easy fold." |
| Obvious, not followed | obvious, you did something else | One line: what the baseline does with this hand. |
| Close | no action reaches 70% | That both are played, and what tips it. |
| Worth a look | everything else | One or two insights. |

The word "mistake" stays reserved for exact price or equity facts.

## Insights (only from calculations)
- **The line:** the weakest hand of the same family that takes the action, or the strongest that does not.
- **What would change it:** the same hand from another seat or stack depth.
- **Your hand on this board** (after the flop): its category and what the range does with that category.

The judge picks by fit: near the boundary, the line; action differs by seat, the seat. Sentences say "you". No disclaimers in the text: the tier badge carries them. No claim to know why the solver does something.

## Slices
1. **The sort.** Judge in the engine; drill, duel and Review use it. The duel's pot-size lines go; after a duel hand it speaks about your first decision that is not obvious, or says nothing. This fixes the complaint.
2. **Preflop insights:** the line and the seat or stack comparison, in en, ru, he.
3. **After the flop:** separate obvious rules (for example no pair and no draw facing a big bet), the board insight, and the sandbox's stack-depth advice replaced. Until then the duel stays quiet on postflop decisions.

## Constraints
One authority (the solved tables), no poker maths in screens, existing teacher components only, no new stored data.

## Known limit
The tables have bug 67 (too few calls, wide defence against 3-bets), so a few "obvious" calls may be wrong until they are rebuilt. Thresholds are constants in one place.

## Not covered
The home greeting, leak map and learn-room teacher lines.
