# Solver product contract: what the user feels, what they can trust (2026-12-21)

Owner direction (2026-12-21): not beating commercial solvers; be good where the work is bounded, versatile and dynamic (walk any hand with the user, even obscure spots, with the solver or a fallback), strong enough to beat good players long run, never dramatically wrong on obvious decisions, no tuning of close mixes. Do not lean on local CPU: it must run on weak hardware.

Tags: **measured** (today, this PC: Core Ultra 9 185H laptop, 22 threads), **target** (not measured), **suspect** (reasoned, weak-PC guess, 3 to 5x slower).

## 1. Principles

1. **Compute once, ship the answer.** Anything bounded (preflop, push/fold, common flop spots) is solved offline and shipped as a lookup table. The user's CPU does a lookup, not a solve. Cloud time for this is cheap (about $0.05 to $0.07 per 1,000 turn spots, plan 3c); the user's CPU time is not.
2. **Anytime answers.** DCFR improves with iterations, so the app shows a usable strategy within seconds and refines it, labelled "refining" until stopped or converged. A weak PC gets the same answer later, not a different product. (Check `step_iterations` already streams; not verified.)
3. **Pick the tier by measured device speed.** A one-second self-benchmark on first run sets defaults (iteration caps, which model). The user can always ask for deeper.
4. **Every answer says what it is.** Tier badge (Exact, Verified, Estimated, Unavailable) plus the wait and the sample behind it. No numeric confidence.
5. **A fallback always exists.** Order: exact solve, neural estimate, nearest solved spot with sizing translation, exact facts only (equity, price, break-even). The last step is never absent, so a walk-through never dead-ends.

## 2. What it feels like

| Situation | Answer comes from | Wait, this laptop | Wait, weak PC | Trust |
|---|---|---|---|---|
| Preflop, common spot | shipped table, interpolated | instant | instant | Estimated (equity-realization model) |
| Push/fold and ICM, up to 9 players | live Rust solve | under 0.3 s (target) | about 1 s (suspect) | Exact within model |
| River, heads-up | exact solve | under 0.5 s (owner measured earlier, not re-run) | 1 to 2 s (suspect) | Exact within bet menu |
| Turn, heads-up | exact solve | 2 to 8 s (plan figure) | 10 to 30 s (suspect) | Exact within bet menu |
| Flop, heads-up, three bet sizes | neural estimate | 25 to 50 s (measured, flop 0, 150 iterations) | 1 to 3 min (suspect) | Estimated; 0.72% pot regret on 1 flop, 9 pending |
| Flop, quick | one-size menu, older student | about 9 s at 100 iterations (measured timing only; accuracy 0.96 and 1.29% on 2 flops, older measurement) | 30 to 45 s (suspect) | Estimated, wider |
| Multiway postflop | exact facts only | instant | instant | Exact facts, no strategy |
| Outside coverage (custom sizes, ICM postflop, PLO) | nearest solved spot, or facts only | instant | instant | Estimated or Unavailable, said plainly |

Rows with "suspect" or "target" are promises we have not yet measured. They are not yet claims.

## 3. Success means these numbers, not average exploitability

You said close mixes do not matter and big errors do. The benchmark that matches is the blunder rate.

- **Blunder:** the action we recommend loses more than 5% of pot against the best action in the exact reference, at a node weighted by how often it occurs. (5% is a starting line for review, not yet derived; set it with you after seeing the distribution.)
- **Pass lines (targets):** Standard tier under 1% of weighted decisions; quick tier under 5%; zero dominated actions.
- **Obvious-decision suite:** about 300 hand-made spots with one clearly correct answer (value-bet the nuts, never fold a made nut hand to a price that is always profitable, do not bluff a river you cannot represent into a range that is all nuts, correct price-based calls). Pass line: 100%. These run on every tier, including the fallback.
- **Worst case over average:** report p90 and worst regret next to the median. A model with a good median and a 6% worst flop fails.
- **Hardware matrix:** every wait figure above re-measured with the process capped to 8 and to 4 threads; weak-PC rows stay "suspect" until then.

## 4. What this changes in the plan

- Benchmarks that need hours of local CPU (100-flop exact suite, about 22 h) move to cloud spot time: about $10 to $14 for one node [model, plan 3c rates]. Needs the owner's yes.
- A smaller student for weak hardware: 768x4 flat (8.9M parameters, about 4x less compute than the 36.6M one) scored 2.99 to 3.22 on the old validation set. It becomes the weak-PC flop tier if the blunder rate allows. Not measured on today's set.
- Shipped lookups before live solves wherever bounded: preflop ladder, push/fold ladder, a curated flop pack (`tools/build-flop-packs.mjs` already exists; contents and size not checked today).
- GPU inference (DirectML) matters more now: it moves load off a weak CPU. Needs licence check and owner yes.
