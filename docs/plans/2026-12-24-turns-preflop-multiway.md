# After v0.4.1: turns, preflop, multiway

Decisions: `AL-30` to `AL-34`. Each step ends in a measurement; a step that misses its mark is reported, not hidden. No dates: what multiway can reach is not known yet.

## 1. Turns as fast as flops
Now: up to about 24 s. Mark: 2 to 4 s on the owner's PC on the worst boards of the benchmark, with at most 2 to 3% of the pot given up on the worst one.
1. Measure where the time goes on the slowest boards.
2. Try a network that answers for the river, as the flop solver does for the turn. The exact solver stays as the check and for a finer answer.
3. Then flops towards 1 s, then solving likely next cards ahead, then weak computers.

## 2. Preflop, complete
1. Table sizes 4, 5, 7 and 9, next to 2, 3, 6 and 8.
2. Cold 4-bets, several callers, limps (first in and behind others).
3. Tournament depths with antes, and 150 to 200 bb.
4. Gate: the obvious decisions still all pass, no spot without an answer that the app can ask for, size and load time measured.

## 3. Multiway postflop
1. An exact solver for three-player rivers, as the reference.
2. Turns, with speed, memory and cost measured.
3. A small training test: does more data make answers better? The measure is how much one player could gain by changing their play. With three players this is a measure, not a proof of the best play, and the app must say so.
4. Only if it does: a cost and an expected gain to the owner, then the large runs (`AL-32`).
5. In the app: `AL-31`.

## 4. In the app, alongside
Whole hands against the solver, every solve kept, tidier Home and Nights, "what if they never fold", a next-card map in place, three habits from recorded hands. First start asks what you play (`AL-33`).

**Street by street (confirmed by the owner, 2026-12-24).** Enter a hand as it unfolds (cards, board, each action) and get the answer at every step, for practice hands, replays and hands that are over. It joins recording a hand and solving a spot. Not for use during a real game: no real-time assistance stays a hard no (`AGENTS.md` 13), and the screen says so.

## 5. Polish, before friends get it
The owner's worry (2026-12-24): always far from release, many bugs, missing polish, a look that feels made by AI. So a stretch with an end:
1. Screen by screen, each one finished before the next: Home, Nights, Review, then Solver, Play, Learn, Settings. For each: remove what repeats, what is hollow and what only decorates; check against `docs/DESIGN_RULES.md`; before and after pictures to the owner, whose eye decides.
2. Every open bug of level P2 or higher fixed or dropped with a reason. No P0 or P1 open.
3. One real evening with the app by the owner, and its annoyances fixed.
Done means those three, not a feeling. New ideas go to `docs/IDEA_BANK.md` meanwhile.

## Out of scope
Real-time assistance; accuracy contests; anything paid; changing who can see the repository before the update address has moved.
