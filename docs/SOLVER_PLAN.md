# Solver plan (current, 2026-12-20)

The one current solver plan. History and the audits behind it are in `docs/archive/solver/` (latest: `SOLVER_MASTER_PLAN_V2.md`, `SOLVER_SECOND_OPINION_V2.md`). Decisions: `DECISIONS.md` `AF-1..6`.

## 1. Where we are

**Code (merged in `main`):** Rust river/turn DCFR with the `F1–F5` fixes (true DCFR averaging, canonical suits, exact 1/45 chance weight, exact all-in matrix, symmetry guard); flop depth-limited solve with a neural turn oracle; `RLM2` model container with abstraction id, trained ranges and OOD threshold; `ort` runtime on desktop (`AF-6`, LOCKED); Rust push/fold + ICM; AWS spot worker (`tools/aws_spot_worker.sh`, `docs/WAVE2_AWS_SPOT_RUNBOOK.md`).

**Data (Google Drive `Riverline/data`):**

| Set | Seeds | Spots | Labels (mean expl, % pot) | Made |
|---|---|---|---|---|
| `golden_v1` shards | various | 105k | ~0.5–0.7 (pre-`F5`) | 2026-12-12 |
| `turn_val_v2_400it` | 9,000,000+ | 2,000 | 0.069 | 2026-12-18, local |
| `turn_train_v2_local` | 2,000,000+ | 25,000 | 0.677 (100 iters, cap hit) | 2026-12-18/19, local |
| AWS `c7g-node1` | 1,000,000+ | 125,000 | 0.36 (150 iters, target 0.35) | 2026-12-19/20, running |
| AWS `c7g-node2` | 1,500,000+ | 125,000 | ~0.36 | 2026-12-19/20, running |

Both AWS nodes: 1.8 spots/s each, started 19:04 UTC Dec 19, expected done about 14:30 UTC Dec 20. Estimated cost of the burst $19–25 (spot price model, check billing).

**Models (Drive `Riverline/models`), all trained on `golden_v1`:**

| Model | Params | val wMAE (% pot) |
|---|---|---|
| `B2_deepsets_w192_r3` | 0.98M | **1.62** (best) |
| `B_deepsets_w128` | 0.32M | 1.80 |
| flat 1536×6, distilled 8× | 36.6M | 2.69 |
| flat 768×4, distilled 1× / 3× / 8× | 8.9M | 3.22 / 2.99 / 2.99 |
| DeepSets w64 r1, distilled 3× | 55k | 3.19 |

**What the distillation curve says:** flat students stop improving with more teacher rows (768×4 flat at 3×) and stay 1.0–1.4 points behind the teacher. The gap is architecture, not data. B2 is under 1M parameters, so shipping DeepSets directly is likely better than distilling, if it is fast enough in `ort`.

## 2. Budget

- Colab: about 740 CU.
- AWS: $100 total; the running burst uses about $19–25 of it. At 1.8 spots/s per `c7g.16xlarge`, 100k `golden_v2` spots cost about $8–10 (15.4 instance-hours at $0.50–0.64).

## 3. The plan, in order (each step has a gate)

1. **When the burst ends ($0).** Stop both instances. Copy the 50 shards (~5 GB) from S3 to Drive `Riverline/data`. Update the runbook seed table with the offsets actually used (node1 1,000,000; node2 1,500,000; local 2,000,000).
2. **Runtime gate for DeepSets ($0, desktop).** Export B2 to ONNX, run `src-tauri/examples/bench_flop_ort.rs` at batch 49, FP32 and INT8 `keep_edges`.
   Gate: if DeepSets is within the flop latency budget, the shipping model is a DeepSets model and student distillation is dropped.
3. **v2 teacher and data curve on Colab (about 120–180 CU).** Same B2 shape on the 250k AWS spots, scored on `turn_val_v2_400it`: (a) 62k / 125k / 250k subsets, (b) one wider variant (w256, 3 rounds), (c) 250k plus the 25k local set (noisier labels) to see if it helps.
   Gate: if error still falls from 125k to 250k, more data pays; go to step 5. If it is flat, skip step 5.
4. **On-policy turn ranges ($0, code).** The plan calls for 20–25% of v2 data to come from turn ranges that a flop solve actually reaches. The datagen range mix today is realistic, recursive and node-locked only. Add an on-policy mode that uses the step 3 teacher inside the flop solver to harvest ranges.
5. **Datagen fixes, then AWS round 2.** First (code, $0): suit-symmetric range sampling, joint stack/pot sampling with a realistic SPR mix, smaller shards with a flush on interruption, active-union DCFR. Benchmark on `turn_val_v2_400it` that labels match. Then the run (about $45–55, keep about $20 in reserve).** 400–500k more spots with `--iters 150 --target-expl 0.35`, 20–25% on-policy, new disjoint seeds (start at 3,000,000). Stop instances when done.
6. **Final teacher on Colab (about 150–250 CU).** All v2 data, best shape from step 3. INT8 `keep_edges`, pack `RLM2` with `abstraction_id` 3 and the trained ranges. Keep about 300 CU in reserve.
7. **Rust ship gate ($0).** `golden_flop` best-response exploitability on 50–100 flops with the real model, leaf-tolerance sweep {0, 0.02, 0.05, 0.1}. Ship only if median exploitability ≤ 1.0% pot and worst ≤ 3.0% pot (`AF-6`).
8. **Wire into the app (Wave 3).** One Rust `SolverOracle` behind Solver, Play, Duel, Record → solver check and Review, every answer with its tier badge (Estimated, in-abstraction).

## 3b. External solver audit (2026-12-20), checked against the code

The owner pasted a 40-item audit. What the code shows:

- **Fixed today:** TS solvers, preflop EQR script and shipped WASM used `(t/(t+1))^γ` as the DCFR average weight (Rust had `t^γ` since Dec 18); turn range EVs were not zero-sum (now weighted by unblocked opponent mass, Rust test asserts OOP + IP = pot); turn progress measured every 50 iterations instead of 25 and ran the final best response twice; training full-hand mode solved the turn with the flop solver and the turn card dead.
- **True, worth doing before AWS round 2 (step 5):** per-combo random dropout in `datagen.rs` breaks suit symmetry so fewer rivers merge; pot and SPR are sampled independently (on the burst config 38% of spots have effective stacks above 150 bb, 26% above 300 bb; with no rake only SPR matters, so the real cost is the SPR mix, about 17% of spots above SPR 10); `SHARD_SIZE=5000` with no flush on a spot interruption; DCFR runs on all 1,128 combos instead of the active union; turn fold payoffs loop over every river branch (closed form exists); per-leaf allocations in the Rayon loop.
- **True, desktop:** the turn IPC builds rivers in JS and passes `iso_perms: Vec::new()` (no suit merging on desktop turn solves); ORT session has no graph-optimisation or thread settings; `lto = false` (chosen in v0.2.5 for fast release builds).
- **Overstated or moot:** the bet-menu mismatch (#18) and the "3.06% MAE" label (#22) concern the native flop-neural solve, which the UI does not call yet; the label is accurate for the JS leaf net that is used. Strided regret matching (#5) is a modest vectorisation gain, not page thrashing. Exact float equality in flop isomorphism (#17) can only lose merges, never give wrong numbers.
- **Ideas to test, not facts:** PCFR+ (#7), active-combo DeepSets export (#28, same outputs if inactive combos really pool to zero, verify on the B2 graph), factored first layer (#29), loss re-weighting (#20, #21), batched validation (#31).

## 4. Rules

- Never mix pre-`F5` and post-`F5` labels in one training run.
- Every new dataset gets a disjoint seed range, recorded in this table before it starts.
- All v2 data uses `--iters 150 --target-expl 0.35` so labels share one noise level.
- A number goes into this file only with the run or file it came from.
