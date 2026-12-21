# Solver audit, improvement backlog and benchmark ladder (2026-12-21)

Companion to `2026-12-21-bounded-solver-plan.md`. Evidence tags: **[checked]** read in the repo or measured today; **[suspect]** reasoned, not checked; **[memory]** about other tools, verify before quoting; **[model]** arithmetic from stated assumptions.

## A. Defects and inconsistencies found

| # | Finding | Evidence | Effect | Fix |
|---|---|---|---|---|
| A1 | **INT8 is dynamic quantization**, so activation scales are computed per batch and a leaf's output depends on what else is in the batch | `tools/int8_quantize.py` calls `quantize_dynamic`; plan E2 measured strategy differences up to 0.53 for an identical algorithm batched differently [checked] | This is why mega-batching (2.1 to 2.4x per iteration) and the leaf cache never paid off, and why results vary slightly run to run | Static quantization with calibration rows (or FP16). Test: same row in batches of 1, 49, 500 gives the same output within 1e-4 |
| A2 | **The gate harness ran with the safety checks off.** `bench_flop_ort` sets the trained box, OOD threshold and rake gating only if the model carries metadata; a plain `.onnx` has none | `bench_flop_ort.rs` lines 228 to 234; flop 0 printed `max_ood=75.02 ood_rate=0.000` while the manifest threshold is 45.69 [checked] | Accuracy numbers are valid, but the OOD guard and rake gate were not exercised by the gate | Pack the model as `RLM2` with its manifest before the gate; add an OOD-fires test |
| A3 | **Gate is smaller and narrower than the plan.** Plan: 50 to 100 flops. Harness: 10, all one 3-bet-pot range pair (R about 150) at 12 bb pot and 42 bb stacks, or 18 bb all-in | `golden_flop.rs` [checked] | A median of 10 flops cannot resolve a 0.1 to 0.3 point change (plan E2 already said so). Single-raised pots with wide ranges are not covered at all | Flop suite of 100 (S1 below); state plainly where the reference cannot go |
| A4 | **Header criteria not implemented.** `bench_flop_ort.rs` lists "average EV lost on a top-action miss under 0.3% pot" and "turn-collapse ON vs OFF delta", but `golden_flop` prints only regret and root-action agreement | Both files [checked] | Two of four documented pass criteria are never measured | Implement or delete them from the header |
| A5 | **The reference is not itself converged-and-reported.** Regret is measured against an exact solve at 150 iterations; its own exploitability is not printed | `score_locked_flop_regret` uses the reference EV as the baseline [checked] | Regret has an unknown reference error inside it | Print the reference exploitability; run flop 0 at 150 and 400 iterations and compare |
| A6 | **Hardware mislabelled in the plan.** Results say "Ryzen, 22 threads"; this PC is an Intel Core Ultra 9 185H laptop (16 cores, 22 threads) with an Intel Arc iGPU, no NVIDIA GPU | Windows hardware query today [checked] | Timings quoted as "desktop" are laptop numbers. Friends' PCs may be slower | Correct the label; add a thread-capped run (S7) |
| A7 | **My E1 commit broke `golden_flop`** (deleted two methods it calls). Fixed in `b074e59` | `cargo build` error [checked] | The ship gate could not run on `main` | Fixed. Add `cargo build --examples` to the solver CI so it cannot recur |
| A8 | **Timing figures disagree**: the same flop gives 236 ms/iter at 100 iterations and 328 ms/iter at 150 | Today's runs [checked] | Per-iteration cost is not constant, so "ms per iteration" is a bad unit | Report seconds per solve at a stated iteration count |
| A9 | Flop leaf cache hit rate was 20 of 3,280 calls | `cache_hits=20` [checked] | The cache costs memory and saves nothing at tolerance 0 | Resolved by A1 or removed |

## B. Weaknesses, by area

- **Flop (open):** student sits about 1.0 point behind its teacher; flat students did not improve with more teacher rows. Data came from sampler ranges, not ranges a flop solve actually reaches (the plan's step 7, "on-policy turn ranges", was never done). Heads-up only. One bet menu.
- **Speed:** 25 to 50 s per three-size flop on a 22-thread laptop; unknown on a 4-core laptop. [suspect: 3 to 5x slower]
- **Preflop:** 17 solved two-player spots, a hazard hack for seats between, one realization constant per spot (see bounded plan).
- **Push/fold:** at most 2 callers, fictitious play for 3+ players (no unique equilibrium), no bounties, never timed here.
- **Multiway postflop:** facts only (equity, pot odds, break-even), no strategy.
- **ICM postflop, PKO postflop, rake-specific flop, custom bet sizes on the neural path:** none.
- **Measurement:** single seeds, no confidence intervals on model comparisons; validation data comes from the same sampler as training.

## C. Improvements, ranked by gain per effort (all run on this PC unless noted)

1. **Static INT8 or FP16** (A1). Hours of work, no cloud. Unlocks mega-batching (about 2x measured) and determinism.
2. **Iteration-vs-regret curve** on flop 0 at 50, 100, 150, 250. Leaf error sets a floor, so late iterations may buy nothing; if 60 to 80 suffice, that is 2x for free. Cost: four 50 s neural solves plus four exact scorings.
3. **Early stop** when strategy change between checkpoints falls under a threshold (turn already stops on target exploitability).
4. **Thread tuning.** ONNX Runtime threads versus flop-traversal threads may oversubscribe 22 logical cores. Measure at 4, 8, 16.
5. **Closed-loop benchmark** (preflop to flop): take our preflop ranges, run our flop solver, compare realized equity to the preflop realization constant. This measures the preflop error directly, with no outside reference. See S6.
6. **On-policy leaf data** for the student (about 20 to 25% of rows from ranges a flop solve reaches). Only if S1 shows leaf shift; budget for 150k spots is roughly $8 to $10 at the measured AWS rate [model, from plan 3c]. Needs your yes before any spend.
7. **GPU inference through DirectML** (this PC has an Intel Arc iGPU). Unmeasured; DLL licence check and your yes first (plan E4).
8. **Longer or wider student.** Loss was still falling at epoch 30. 60 epochs is about 2 h 40 min more on Colab; 2048x6 costs latency. Last resort, since both are manual Colab time.
9. **Bucketed DeepSets** (run the per-combo network on about 169 classes or canonical combos instead of 1,326): a research bet for teacher accuracy at near-flat speed. Needs training; park.
10. **Features other tools have, cheap on top of what exists:** node locking on turn and flop; ICM terminal values on river and turn (exact solver, no network); warm start when a bet size changes.

## D. Benchmark ladder: how we know it succeeded

Each has a number, a command and a pass line. "Measured" means in a committed result file, not in chat.

| ID | What | Pass line | Cost |
|---|---|---|---|
| S1 | **Flop suite**: 100 flops stratified by texture (rainbow, two-tone, monotone, paired, connected, high, low) and SPR, regret against exact | median at most 1.0, p90 at most 2.0, worst at most 3.0 (% pot); reference exploitability reported and at most 0.5 | about 13 min per flop, 22 h unattended |
| S2 | Iteration curve (above) | the chosen default is within 0.1 point of the 250-iteration result | 1 h |
| S3 | **Batch invariance** | same row, batches 1 / 49 / 500: max difference under 1e-4 | minutes |
| S4 | **Cross-solver agreement** on river and turn trees against an independent open-source solver run outside this repo (for example postflop-solver or TexasSolver; both believed AGPL [memory], so no code enters the repo and your yes comes first) | exploitability both at most 0.5% pot; EV difference at most 0.1% pot; strategies agree on at least 95% of range weight | a day |
| S5 | **Push/fold**: HU equals `pushfold_exact.py`; 3+ player exploitability bounded; spot-checks against a published Nash push/fold chart | HU max difference under 1e-6; reported exploitability under 0.5% pool | hours |
| S6 | **Preflop**: (a) HU consistency with push/fold at short stacks; (b) closed loop: preflop realization versus realized flop-solver equity, per hand class; (c) owner's named reference, difference in points per class | (b) mean absolute difference reported, goal under 5 points; (c) reported, no pass line until a reference exists | days |
| S7 | **Latency at three hardware classes**: this PC at 22 threads, capped to 8, capped to 4 | Quick flop at most 10 s on 8 threads; Standard at most 45 s; push/fold at most 300 ms; turn at most 5 s | hours |
| S8 | **OOD and fallback**: spots outside the trained box raise the flag and route to the fallback | 100% of a hand-made out-of-box set flagged; 0 false flags on S1 | hours |
| S9 | **Metamorphic tests**: suit permutation leaves strategy unchanged; mirrored spot gives mirrored result; solving twice gives the same answer | differences under 1e-6 (FP32) | hours |
| S10 | **Regression pins**: commit S1 summary, S5 and S7 numbers; CI fails on a worse median | exists and runs in CI | half a day |

For "competitive with the market": S4 is the only honest head-to-head available without paid software, and only on river and turn. Commercial solvers are usually run to roughly 0.1 to 0.5% pot exploitability [memory]; S1's reference and S4's pass line use that range. We do not claim parity on the flop; we publish S1's numbers.

## E. Resources

- **Budget on hand:** about $40 AWS (on hold), Colab compute units (remaining count not checked today).
- **Where money helps:** only item C6, and only after S1.
- **Where it does not:** everything else here is local CPU time. The full benchmark ladder is about two days of unattended runs.
