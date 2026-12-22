# Slice: Review says why (first explanations slice)

**After this slice the owner can:** open any decision in Review, press "Why this action?" and read how their action compares with the baseline and one fact that explains it.

**Why now:** today the answer is always "no verdict". The claim gate (`engine/narrative/claimGate.ts`) needs a best action and an EV difference; `ReviewRoom.tsx` passes neither, and the question only appears when equity exists.

**Budget:** one session. Stop and show what exists if it runs over.

## What is in
- Screens: the existing "Why this action?" answer in Review, for preflop, flop, turn and river decisions that have a baseline answer. It appears for every such decision, not only those with equity.
- The answer, at most three short sentences:
  1. **Comparison:** what you did and how often the baseline does it, in the existing bands (close at 25% or more, differs from 8%, far below 8%), with the baseline's most frequent action.
  2. **One reason**, the first that applies: price against equity (a call or a fold facing a bet); your hand was outside the baseline's range, and from which street; the raise size you used was not in the tree; you acted from a close mix (top action under 60%).
  3. **How sure:** "Estimated", plus what was assumed (ranges from the line so far).
- No reason applies: say the comparison only. No invented cause.
- Kit components used: `AskTeacherMenu`, `ChipButton`. None added.
- Engine (API change, needs your yes): `DecisionFacts` gains the played frequency, band, "outside range" and size-match fields; the claim gate gains a frequency-only verdict; the realizer gains those sentences. No new calculation.
- Stored data: none.
- Messages: en, ru, he, in the realizer beside the existing ones.

## What is out
- Training answers (next slice), multiway decisions, range and nut advantage, blocker examples.
- The preflop hand-class reasons (`hand-explainer.ts`): lines such as "plays for maximum pot growth" are not backed by a solver fact.
- Any "mistake" wording. A frequency difference is not a mistake.

## Motion moments on these screens (built / missing)
- Built: chip press. Missing: none added; the answer appears at once.

## Risks and edge cases
- A rare action can have equal EV. The wording says "differs from the baseline's mix", never "worse".
- Flop answers come from the neural model: say so, and on 3-bet pots with narrow ranges "far" has been wrong more often (`docs/plans/2026-12-22-flop-verdicts.md`).
- After a deep all-in the tracked range can be wrong (bug 62): no range reason there.
- Hebrew: every card, amount and percentage stays left to right.

## Questions for the owner (each with a recommendation)
1. Judge by frequency on every street, and add the EV difference only where the turn or river solve reports one? **Recommend yes**, worded as "in the baseline's model".
2. Leave the hand-class reasons out? **Recommend yes**; we can rewrite them from facts later.

## Done means
- The owner can do the sentence at the top, in the installed app, at 1920×1080 and 1366×768.
- Golden tests cover each sentence choice; the gates in `AGENTS.md` §11 pass (output in the report).
- `docs/STATE.md` is updated.
