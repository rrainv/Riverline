# Slice: multiway verdicts in Review (`AL-6`)

**After this slice the owner can:** open a recorded hand with two or more opponents, say what kind of player each one is, and see the value of each of their own options on the flop, turn and river, and of iso-raising limpers preflop.

**Builds on:** `docs/plans/2026-12-22-multiway-engine-design.md`; `engine/multiway/` (slices 1.1, 1.2) is committed and not shown anywhere.

## First, make the engine honest enough to show (no screen)
The committed engine has three gaps that would give wrong advice:
1. **Preflop actions are ignored.** An opponent's range is the top share of hands for their type, whether they limped, called a raise or raised. Narrow it by what they actually did.
2. **Opponents never raise.** Betting looks safer than it is. Each type gets a raise share against a bet; hero then folds or calls.
3. **Hands are checked down after the current street.** Kept for this slice, and said on screen. It flatters draws and weak made hands that would face more betting.

Also still unsupported and stated as such: hero facing a raise, and players all-in from an earlier street.

## What is in
- Review, hero decisions with two or more live opponents: replaces "covers heads-up pots only".
- One row per option: action and size, expected value in bb, sampling error, which is highest under these assumptions.
- One opponent-type picker per seat (five presets), default Regular, not saved with the hand.
- Preflop iso-raise sizing against limpers.
- Tier always Estimated, with the assumptions listed. No "mistake", no close or far badge.
- Kit: existing components; the picker uses an existing select or segmented control.
- Engine calls: `multiwayFromState`, `evaluateMultiwayDecision`, `evaluateIsoDecision`, run in the worker (new message type).
- Messages in en, ru, he.

## What is out
Editing single numbers in a profile, saving types with a hand or a player, Sandbox and Solver entry points, learning tendencies from recorded hands.

## Risks
- The numbers rest on the opponent types, which are our assumptions. Changing a type can change the best action; the screen has to make that obvious.
- Sampling: two options closer than twice their error are shown as "too close to call".

## Done means
Hand-worked engine cases pass; every multiway flop, turn and river decision in a test hand shows values or a stated reason; all gates pass; `docs/STATE.md` updated.
