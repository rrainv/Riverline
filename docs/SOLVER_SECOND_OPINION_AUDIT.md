# Solver second-opinion audit (2026-12-12)

Scope: independent review of the solver architecture, code, and cloud-spend plan in the second-opinion handoff. It takes the owner's measured results (scaling table, 0.77 spots/s, 0.645% pot label noise) as given. Nothing here re-measures them.

Basis for each claim: **[code]** read from the repository, **[model]** arithmetic from the owner's numbers and stated assumptions, **[judgement]** my assessment, **[unverified]** an estimate that should be checked before relying on it.

## 1. Verdict

The foundation is strong and the direction is right. The plan as written is **partly unreasonable on three points** and should be adjusted before cloud money is spent:

1. The sub-1.5s fast flop solve is blocked by the solver loop, not by model quality or compute. More cloud spend cannot fix it (Section 4).
2. The 1.3-1.6% pot Turn oracle target is not reachable at the planned data volume. The owner's own scaling curve predicts about 2.2% at 1M spots (Section 5).
3. The data volume planned (750k-1.2M spots) was costed for the cheap tree, but the plan asks for the expensive one. $30-40 buys far fewer `golden_v2` spots than `golden_v1` spots (Section 6).

The preflop, push/fold, exact river and exact turn paths are reasonable and mostly independent of the cloud decision.

## 2. What is good

- **Datagen scales out with no coordination [code].** Every spot is seeded from `seed_offset + index`, so N machines can generate disjoint shards in parallel. Throughput grows linearly with cores. This is the best property of the whole pipeline and it is what makes the CPU rental sensible.
- **Zero-dependency, deterministic solver core [code].** Exact suit-isomorphic river branches, zero-reach combos kept in labels, and reproducible per-spot seeds.
- **A proper validation instrument exists [code].** `golden_flop` uses the identical bet abstraction as datagen, so it can isolate neural-leaf error with no tree-mismatch error.
- **Trainer fundamentals are right [code].** Stabilizer-group averaging at validation, 24x suit augmentation, a range-weighted plus uniform loss, a zero-sum head, and an OOD detector.
- **Training is cheap relative to data.** About 5.5 min of A100 for the 105k-spot 1536x6 model means the 585 Colab CUs cover training with a large surplus. Data generation, not training, is the scarce resource.
- **Honest product framing.** Exact, Verified and Estimated tiers, with an exact Deep Solve backup for out-of-distribution spots.

## 3. What is bad

- **The flop solver wastes oracle calls [code].**
  - `step_iterations` runs two traversals per iteration (`flop.rs:595-596`), and every turn leaf calls the network each time (`flop.rs:492`).
  - The network outputs both players (2652 values) but each call uses one half (`flop.rs:336`), so the second traversal repeats a near-identical call.
  - Leaves are evaluated one at a time rather than gathered into one batch.
- **Datagen is fragile for long cloud runs [code].** The header declares the full spot count at the start, and the Python loader maps exactly that many records. A crash at spot 80k of 100k leaves a file that fails to load. The planned 5,000-spot checkpoints address this and should be treated as required.
- **The solver uses f64 throughout [code]**, which halves SIMD width in the DCFR loops. There is no `target-cpu` setting, so a rented AVX-512 node will not be used unless the build asks for it.
- **The validation set cannot reveal distribution shift [code].** `turn_val_400it.rtsd` comes from the same generator as training. It measures in-distribution error only.
- **"Realistic" ranges are heuristic [code].** `sample_realistic_range` (`datagen.rs:122`) is a hand-written playability score, not solver-reached ranges. It will not reproduce correlated structure such as a condensed range after a flop c-bet and call.
- **The handoff is stale on question 1.** `datagen.rs:234-250` already mixes 50% heuristic realistic, 30% recursive and 20% node-lock distorted ranges.
- **Shipping runtime is unsettled [code].** `tract-onnx` does not cleanly run an INT8 export; `ort` adds DLL and System32 conflicts and a new dependency that `AGENTS.md` section 6 requires owner approval for.

## 4. Why the fast flop solve is blocked

- Oracle calls per solve = 2 x iterations x showdown leaves, each a `[49, 2711]` batch [code].
- `golden_v1` (66% + all-in, raise cap 1) has about 5 non-all-in leaves; a 3-sizing + all-in tree has about 13 [model, hand-counted from `build_street_tree`].
- Inference cost is linear in rows (compute bound), so batching does not help. A 1.5s budget therefore allows only a few dozen iterations with the current loop, and fewer with the larger tree [model].
- This is an engineering problem. Fixes, in order of value:
  1. Use both output halves per call (2x).
  2. Lazy leaf refresh: reuse leaf values until input reaches move past a tolerance (5-20x, [unverified]).
  3. Warm-start from the previous street or the equity-realization strategy.
  4. A distilled 3-5M-parameter student for the Fast tier. Student inputs are free (random ranges); only teacher labels cost anything.
  5. Suit-isomorphic collapse of the 49 turn cards on monotone, two-tone and paired flops [unverified].

## 5. Scaling math

- Owner's table: 11,426 to 105,270 spots took error from 6.04% to 3.57% (exponent about 0.24). 49,895 to 99,700 gives about 0.21, so the curve is flattening.
- Prediction at 1M spots: about 2.2%. Reaching 1.5% needs about 7M [model].
- The owner's result that 13.9M to 36.6M parameters improved only 0.07% at 105k shows the limit is data and inductive bias, not capacity.
- Label noise (0.65% pot) matters little at 3.5% error (negligible in quadrature) and starts to matter below about 1.5%.

## 6. Cost model

- Owner's rate: 0.77 spots/s on a 14-thread Ryzen 7 5700X at 200 iterations, `golden_v1`.
- 1M `golden_v1` spots on that machine: about 15 days. On a 128-vCPU rented node at roughly 3-5 spots/s [unverified]: about 55-90 hours, about $30-45.
- `golden_v2` (3 sizings + all-in, overbet) multiplies leaf count and river subtree size. Estimated 4-10x per spot [model]. At 5x, $35 buys about 100-250k spots, not 750k-1.2M. Measure `--abstraction rich_v1` (already in `datagen.rs`) for the real multiplier.
- Current generator ranges (`datagen.rs:252-255`): SPR log-uniform in [0.35, 10], pot 4-40bb, rake 0. The planned SPR range [0.3, 25] and rake inputs widen coverage, which dilutes a smaller dataset.

## 7. Answers to the 8 questions

1. **Distribution shift.** Likely a real risk, and the handoff understates the current mix (already 50% realistic). The heuristic is not solver-derived. Add an on-policy round: solve flops with the current net, sample turn ranges from those strategies, and use them for 20-30% of data. Stratify validation by range kind, SPR bucket and board texture so shift is visible; the current single aggregate hides it.
2. **Label noise vs spot count.** Keep 200 iterations. At 3.5% model error, 0.65% noise is irrelevant; at the planned 1.3-1.6% it would matter, but that target is not reachable at the planned volume. A 125% overbet is not the main cost multiplier; the product of turn leaves and river subtree size is. Adaptive stopping (end when exploitability is below about 0.5% pot) is a better lever than fixed iterations.
3. **Architecture.** A flat MLP must learn blocker and card structure from data. A per-combo shared-weight encoder (DeepSets style) with equity-versus-range, rank-percentile and blocker features, predicting the residual from an equity-times-pot baseline, is the stronger bet. Expect 1.3-2x error reduction [unverified]. Test it on the existing 105k shards on free Colab before generating any new data.
4. **Error propagation.** Do not assume 1/sqrt(49) cancellation. Errors are correlated through one shared network, and a depth-limited solver exploits leaf errors adversarially, so flop exploitability scales roughly linearly with leaf error. Validate with best-response exploitability of the net-derived flop strategy inside the exact `golden_flop` tree, on 50-100 flops, reported per SPR and texture.
5. **3 SPR specialists vs one model.** Prefer one model conditioned on log SPR. Splitting 3 ways costs about 3^0.22 = 1.27x in error for no structural gain, because CFVs are smooth in SPR. The exact low-SPR path (SPR <= 3.5) already covers the low bucket.
6. **Preflop anchors.** Feasible with 169 hand classes, MCCFR and an equity-realization abstraction (`preflop_eqr_solve.py` is the base). Solve about 10-12 stack depths and interpolate frequencies. The accuracy limit is the postflop-realization model, not the CFR solve, and "98-99%" has no ground truth to measure against. Prefer a named reference comparison.
7. **Inference stack.** `ort` is still release-candidate software, Windows ships its own `onnxruntime.dll`, DirectML adds roughly 20-35 MB and varies by user GPU, and dynamic INT8 on a regression head costs accuracy that is scarce at about 2%. Since the model is a plain residual MLP, a hand-written Rust forward pass (the `gemm` or `faer` crate) avoids `tract`, `ort` and DLL issues entirely.
8. **Budget allocation.** Run free Colab experiments first (architecture, SPR conditioning, stratified validation). Then spend cash on CPU datagen, with `target-cpu=native` and adaptive stopping. A batched GPU CFR on A100 could reach 10+ spots/s but costs days of development plus bit-parity testing; it only pays off above about 1M spots. Colab GPU VMs offer some free vCPU-hours for datagen (L4 about 8 vCPU, A100 about 12, [unverified]), roughly 15% of a $35 rental; check current CU rates.

## 8. Reachability of the five product goals

| Goal | Verdict | Deciding factor |
|---|---|---|
| 1. Preflop ~99% | Reachable as "matches a named reference", not as "99% accurate" | No ground truth; postflop-realization model dominates error |
| 2. Push/fold 99%+ exact | Reachable | Cheap; subset-DP ICM is fine up to 9 players |
| 3. Postflop 95%+ GTO | Not reachable as stated | Undefined metric; heads-up, fixed tree, off-tree translation, no multiway |
| 4. Fast solve (<1.5s) or reliable backup | Backup reachable, fast solve not with this loop | Solver-loop changes (Section 4), not cloud spend |
| 5. Unified hand-by-hand brain | Reachable | Mostly integration work |

## 9. Structural expansion routes (compute efficiency)

- **River-net hierarchy.** River data costs about 100x less per spot than turn data. A learned river value net as the leaf evaluator inside turn datagen could cut turn label cost by roughly the 46x river-branch factor, at the price of river-net error entering turn labels. It needs a river net accurate to about 0.3% pot. This is the standard river-to-turn-to-flop hierarchy. Research route, not a drop-in.
- **Hard-example mining.** Worst-decile error (10.4%) is about 3x the mean (3.57%). Oversample the regions that fail; typically 1.5-2x data efficiency.
- **Profile setup versus solve.** `build_canonical_river_branches` depends on the board. If setup is a large fraction of spot time, sample several range/SPR/pot variants per board to amortize it.
- **f32 in DCFR inner loops.** About 2x SIMD width, needs an exploitability regression test before adoption.

## 10. Recommended order before any cloud spend

1. Add checkpointed shards and a `target-cpu` build to datagen.
2. Fix the flop loop (both output halves, leaf batching, lazy refresh) and re-measure solve time.
3. Run the architecture and SPR-conditioning experiments on the existing 105k shards on free Colab.
4. Add stratified validation (range kind, SPR, texture) and an on-policy range round.
5. Time `rich_v1` to get the real v2 cost multiplier, then size the CPU rental from it.
6. Decide the Fast-tier target (distilled student, iteration cap) from step 2.

## 11. Process flags (AGENTS.md)

- Section 6: switching to `ort` is a new dependency and needs owner confirmation.
- Section 12: cloud spend needs an explicit owner yes.
- Tier labels: network output stays "Estimated" until best-response exploitability numbers exist.
