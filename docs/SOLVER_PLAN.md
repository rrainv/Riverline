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
| AWS `c7g-node1` | 1,000,000+ | 125,000 | 0.36 (150 iters, target 0.35) | 2026-12-19/20, sampler v2 |
| AWS `c7g-node2` | 1,500,000+ | 125,000 | ~0.36 | 2026-12-19/20, sampler v2 |
| AWS `flopq-11a/b`, `12a/b`, `13a/b` | 3,100,000 to 3,151,999, 3,600,000 to 3,651,999, 4,100,000 to 4,151,999 (labels only) | 156,000 | 150 iters, target 0.35 | 2026-12-23, questions recorded from real flop solves |
| AWS `flopq-val` | 9,100,000+ | 600 | held out | 2026-12-23, recorded with another seed; its flop types overlap the training ones |

AWS burst finished Dec 20 (~14:30 UTC): 250,000 spots in 50 shards. Exactly one record is bad: node 1 part00023 record 4960 (spot seed 1,119,960, pot 86 bb, 118.5 bb behind) has NaN exploitability and 1,082 NaN labels. The old solver code (git 0d0a636) reproduces the NaN locally; the current code solves the same spot to 0.24% pot in 100 iterations, cause not pinned. The trainer now drops any non-finite record and counts it; datagen no longer writes one (logs `[nonfinite] spot N`, manifest `skipped_nonfinite`). The log's per-shard `mean_expl` was a running mean, so every shard after the bad one also read NaN. The rest of the data is valid; the sampler v2 stack mix (38% of spots deeper than 150 bb effective) only makes it less efficient, not wrong.

**Measured 2026-12-20 (44 spots, AWS flags, 22 threads, Ryzen):** old code 325 s; new turn core 188 s (1.73x) with sampler v2; sampler v3 on its deeper, more realistic spots 180 s with fewer iterations (112 vs 120). Label noise between two equally valid solves (float-rounding change only): mean 0.07% pot, p99 0.7% pot, so far below model error (1.6%).

**Models (Drive `Riverline/models`), all trained on `golden_v1`:**

| Model | Params | val wMAE (% pot) |
|---|---|---|
| `B2_deepsets_w192_r3` | 0.98M | **1.62** (best) |
| `B_deepsets_w128` | 0.32M | 1.80 |
| flat 1536×6, distilled 8× | 36.6M | 2.69 |
| flat 768×4, distilled 1× / 3× / 8× | 8.9M | 3.22 / 2.99 / 2.99 |
| DeepSets w64 r1, distilled 3× | 55k | 3.19 |

**What the distillation curve says:** flat students stop improving with more teacher rows (768×4 flat at 3×) and stay 1.0–1.4 points behind the teacher. The gap is architecture, not data.

**DeepSets runtime gate (run 2026-12-20, failed):** `bench_flop_ort`, flop 0, same 9,702 leaf rows: INT8 flat student `C_student_1536x6` 93–104 ms per flop iteration; B2 FP32 3,193 ms; B2 INT8 (`keep_edges`) 2,332 ms, about 22x slower. B2 runs its network once per combo (1,326 per row, 3 rounds), about 650 MFLOP per row against about 20 MFLOP for the flat student, so this is the architecture, not tuning. The shipping model stays a distilled flat student; DeepSets is the teacher. Export parity FP32 ONNX vs PyTorch: 6e-6.

## 2. Budget

- Colab: about 740 CU.
- AWS: $100 total; the running burst uses about $19–25 of it. At 1.8 spots/s per `c7g.16xlarge`, 100k `golden_v2` spots cost about $8–10 (15.4 instance-hours at $0.50–0.64).

## 3. The plan, in order (each step has a gate)

1. **Burst data to Drive: done (2026-12-20).** Both instances terminated; 50 shards + 2 manifests copied to Drive `Riverline/data/aws_v2` via presigned links from CloudShell. Delete the S3 copy after the first Colab run reads it. `tools/riverline_colab.ipynb` cell 4 now runs step 3 on `main`.
2. **Runtime gate for DeepSets: done, failed** (see section 1). Distillation stays.
3. **v2 teacher and data curve on Colab (about 150–200 CU).** First `python tools/train_turn_mlp.py --selftest` (seconds). Then B2 shape on the 250k AWS spots, scored on `turn_val_v2_400it`: (a) 62k / 125k / 250k subsets; (b) at 125k, one run each with `--loss-norm pot_plus_stack --loss-scale sqrt`, `--uniform-weight 0.1`, `--rake-loss-kind huber --rake-loss 0.1`; (c) one wider variant (w256, 3 rounds).
   Gate: keep a loss change only if it lowers val wMAE; if error still falls from 125k to 250k, more data pays (step 5).
   Then distil the best teacher into flat students (the shipping path): 1536×6 at 8x was 2.69% on v1; the target is closing the 1.0–1.4 point gap to the teacher (ideas: more teacher-labelled rows from v3 ranges, a wider flat student if latency allows).
   **Step 3 so far (2026-12-20):** `T_base_125k` (B2 shape, 60 epochs, L4 at ~98 s/epoch, ~1 h 40 min): val wMAE **1.657% pot**, all-combo MAE 1.771%, worst decile 4.109%, R² 0.9987; it gains under 0.01 points after epoch 50 (1.660 at 50, 1.657 at 60). Not comparable with B2's 1.62% on `golden_v1` (other validation set, no rake, narrower SPR). Remaining runs are in two notebook groups: A = data curve (250k and 62k at 60 epochs), B = loss and width tests at 125k with 30 epochs against a 30-epoch baseline (the LR schedule is cosine over `--epochs`).
   **Group A data curve (A100, ~51 s/epoch at 250k):** val wMAE 62k **1.853%**, 125k **1.657%**, 250k **1.561%** (worst decile 4.493 / 4.109 / 3.905%; R² 0.9980 / 0.9987 / 0.9987). Each doubling buys about half the previous gain (−0.196, then −0.096 points); a geometric fit puts the floor near 1.47% at this width and label quality, so 1M spots would reach about 1.49–1.50%. More data still pays, but little: round 2 waits for group B's w256 result (if width helps, capacity rather than data is the limit).
   **Group B (125k, 30 epochs, vs `T_base_125k_e30` 1.824%):** `pps_sqrt` 1.998% (worse, dropped); `uniform01` 1.802% but all-combo MAE worse (1.976 vs 1.938), within noise, dropped; **rake Huber 1.723%** (worst decile 4.244 vs 4.402) kept; **w256 1.716%** (1.73M params, ~14% slower per epoch) kept. Each is worth about as much as doubling the data. Single seed each, so gains near 0.02 points are noise; the two ~0.1 gains are taken as real. Group C tests them together: `T_w256_rh_125k` (30 epochs) and `T_w256_rh_250k` (60 epochs, the teacher candidate).
   **Group C:** `T_w256_rh_125k` (30 epochs) **1.656%** (vs 1.824: −0.168, about 80% of the two gains added); **`T_w256_rh_250k` (60 epochs) 1.480%**, all-combo 1.591%, worst decile 3.795%, R² 0.9989 (vs `T_base_250k` 1.561: −0.081). Teacher for distillation: `T_w256_rh_250k`. Round 2 on hold: the teacher gains 0.08 points from width and loss at 250k, while the flat student sat 1.0–1.4 points behind the v1 teacher, so distillation is the larger error and it needs no new solved spots.
4. **AWS bakeoff of the new code (about $1).** `MODE=bakeoff SAMPLER=v3`, 2,000 spots on one `c7g.16xlarge`, seeds 3,000,000+. Measures ARM spots/s for the new core and v3 sampler, and gives a v3 sample to compare against v2 in the step 3 model.
   **Bakeoff result (2026-12-20):** 2,000 spots, sampler v3, new code, one `c7g.16xlarge`: **2.72 spots/s** (burst 1, old code and sampler v2: 1.80; 1.51x), mean exploitability 0.390% pot, mean 114 iterations, 0 non-finite records, 736 s. At the burst's ~$0.50–0.65 per instance-hour that is about $0.05–0.07 per 1,000 spots, so $40 buys roughly 600–750k spots (more with active-union labels if its Colab A/B passes).
5. **AWS round 2 (about $40–50, keep about $20 in reserve).** Sampler v3, 1,000-spot shards with the stop file, `--iters 150 --target-expl 0.35`, new seeds from 3,100,000. If step 4 confirms about 1.8x per spot, $40 buys roughly 600–800k spots instead of about 400k. Size it from the step 3 data curve.
6. **Active-union solving (code, $0, optional before step 5).** DCFR on combos either player holds (54% of combos on average), then one best-response pass for the rest. Expected about 1.6x more. It changes what the labels of unheld combos mean (best-response value instead of their own average strategy's value), so it needs its own label comparison on `turn_val_v2_400it` before any data is generated with it.
7. **On-policy turn ranges ($0, code).** 20–25% of later data from turn ranges a flop solve actually reaches (the step 3 teacher inside the flop solver).
8. **Final teacher on Colab (about 150–250 CU).** All v2 data, best shape and loss from step 3. INT8 `keep_edges`, pack `RLM2` with `abstraction_id` 3. Keep about 300 CU in reserve.
9. **Rust ship gate ($0).** `golden_flop` best-response exploitability on 50–100 flops with the real model, leaf-tolerance sweep {0, 0.02, 0.05, 0.1}. Ship only if median ≤ 1.0% pot and worst ≤ 3.0% pot (`AF-6`).
10. **Wire into the app (Wave 3).** One Rust solver interface behind Solver, Play, Duel, Record → solver check and Review. The desktop turn solve then builds its tree and canonical river branches in Rust (today JS builds them and sends about 2 MB per solve, with no suit merging); the flop preset defaults to the model's bet menu (`golden_v2`: 33/75/125%, raise cap 1); a custom menu solves without the neural leaf and says so.

## 3b. External solver audit (2026-12-20): what was done

| Item | Status |
|---|---|
| Turn range EVs not zero-sum (#14), turn progress cadence and double BR (#16), training turn street (#15), `.rlm` names (#22) | Fixed (commit `2539e04`) |
| DCFR average weight in TS solvers, WASM and preflop script (#19, wider than reported) | Fixed; preflop tables regenerated (largest change 0.5 points) |
| Turn RAM and allocations (#2, #3, #4), strided regret matching (#5) | Fixed: shared river topology, per-depth scratch, unit-stride regret matching, no per-leaf allocation in the parallel loop. Bit-identical labels. |
| Closed-form turn fold (#1) | Done when all 48 rivers are present; unit-tested against the 48-river sum |
| Zero-reach pruning (#6) | Tried and dropped: no speed-up, exploitability doubled |
| O(R^2) river best response (#9) | Fixed (O(R)); WASM vs TS parity within 1e-6 |
| Suit-symmetric sampling (#23), joint stack/pot (#25), shard size + interruption flush (#27) | Done as `--sampler v3`, `--stop-file`, 1,000-spot shards (v2 still reproduces existing data byte for byte) |
| Active-union DCFR (#24) | Step 6; label meaning changes for unheld combos |
| ORT session tuning (#34) | Done; no measurable change (within noise). GPU providers (DirectML) need an extra DLL: owner's call |
| `lto = "thin"` (#35) | Done; full desktop release build 6 min 11 s |
| Factored DeepSets first layers (#29), batched validation (#31), loss and rake-loss options (#20, #21) | Done; loss changes are flags to A/B in step 3 |
| Active-combo-only DeepSets export (#28) | Not applicable: the flop solver needs leaf values for every combo, including ones with zero reach at that leaf |
| Native turn tree in Rust (#33), flop LRU/progress/combo EVs (#36), bet-menu contract (#18) | Step 10 |
| Flop mega-batching and simultaneous updates (#12), flop all-in matrix compaction (#11), PCFR+ (#7) | Open ideas: measure on `golden_flop` when step 9 runs |
| Smaller evaluator tables (#8), parallel BR (#10) | Low value: setup and BR are a few percent of datagen time |
| `tract` removal (#39) | Kept as a feature-gated fallback per `AF-6` until the ship gate passes |
| Retire the TS solver (#38) | Proposed as `D-new-2` in `DECISIONS_REVIEW_2026-12-20.md` |

## 3c. Open experiments (owner, 2026-12-20: "when we have time, find out what they give and whether they are worth it")

Each one is measured before anything ships. "Worth it" means the gain clears the bar below on the stated benchmark; otherwise it is dropped and recorded here with its numbers.

| # | Experiment | How to measure | Worth it if |
|---|---|---|---|
| E1 | **Active-union DCFR** (audit #24): DCFR on combos either player holds (54% on average), then one best-response pass labels the rest | 44 spots, AWS flags, seeds 7,000,000 (same as the 2026-12-20 runs); time, exploitability, and label difference on held combos vs current code; compare unheld-combo labels (best response vs current) | 1.4x or more faster, held-combo labels within the float-noise band (mean under 0.1% pot), and a teacher trained on such labels is no worse on `turn_val_v2_400it` |
| E2 | **Flop solve speed** (audit #12): one network call per flop iteration for all leaves (mega-batching), simultaneous instead of alternating updates, a non-zero leaf tolerance after warm-up | `bench_flop_ort`, flops 0 and 3, INT8 student; ms per iteration and strategy difference against today's output; then `golden_flop` exploitability | 2x or more faster with exploitability no worse than today on `golden_flop` |
| E3 | **PCFR+ instead of DCFR** (audit #7) | Iterations needed to reach 0.35% pot on 44 turn spots, and on the river benchmark spots | Same exploitability in 40% fewer iterations or better (would cut datagen cost and desktop solve time) |
| E4 | **GPU inference on Windows (DirectML)** (audit #34) | `bench_flop_ort` with the DirectML execution provider on the owner's PC; needs `DirectML.dll` shipped beside `onnxruntime.dll` (licence check first) | 2x or more faster flop solves on the owner's hardware, and a clean CPU fallback when no GPU is usable |
| E5 | **Native turn tree in Rust** (audit #33): Rust builds the turn tree and merged river branches, the app sends about 15 KB instead of about 2 MB | Desktop turn solve time and UI-thread time on 3 spots (dry, two-tone, monotone), exact accuracy mode | Measurably faster solves or no UI stall; same tree node ids as the TypeScript builder (inspection must not change) |
| E6 | **Flop all-in matrix on active combos** (audit #11) | Setup time of a flop solve with typical single-raised-pot ranges | Setup time is a noticeable share of a flop solve (over 10%) and drops by half or more |
| E7 | **Closing the student gap** | Distil the v2 teacher into flat students: more teacher-labelled rows from v3 ranges, a wider student if latency allows | Student within 0.6 points of the teacher's val wMAE at no more than about 110 ms per flop iteration |

**Results (2026-12-20, Ryzen, 22 threads, `RUSTFLAGS=-C target-cpu=native`).** Turn work: 44 spots, seeds 7,000,000, `golden_v2`, cash rake, sampler v3, `--target-expl 0.35 --iters 150`. Flop work: `bench_flop_ort` with `C_student_1536x6_int8.onnx` (golden_v1), 100 iterations, scored by `golden_flop --iters 100`. Measurement code for every experiment is on branch `exp/solver-experiments` (commits `59b3369`, `d4d899f`); only E1 was merged.

| # | Measured | Verdict |
|---|---|---|
| E1 | Per-spot CPU time 2,646 s to 1,607 s (**1.65x**; wall 176.6 s to 123.2 s, 1.43x, limited by the slowest spots). Held combos 54.7% on average. Exploitability unchanged (mean 0.349 vs 0.348% pot; reduced and full core agree exactly). Held-combo labels vs current code: mean 0.0017% pot (OOP) / 0.0012% (IP), p99 0.05%, max 0.48%. Unheld combos move up by the best-response gap: mean 0.37% (OOP) / 0.26% (IP), p99 1.8% / 1.5%, max 6.1%. | **Kept behind `datagen --active-union`, off by default.** Two bars passed; the third (a teacher trained on such labels no worse on `turn_val_v2_400it`) needs Colab. Its shards carry `solver_version` 3, so they never mix with version 2 data; the trainers accept a v2 validation set for a v3 run. Default output is byte-identical to before (`cmp` on the 44-spot shard). |
| E2 | ms per flop iteration, flop 0 / flop 3: per-leaf (today) 107.9 / 120.7; batched alternating 97.4 / 95.9; **simultaneous 50.8 / 50.0** (2.1x / 2.4x); simultaneous with tolerance 0.02 after 30 iterations 46.0 / 47.4; batched with that tolerance 71.8 / 81.6. `golden_flop` regret (% pot, mean of both players), flop 0 / flop 3: per-leaf 0.960 / 1.294; batched 0.927 / 1.749; simultaneous 1.036 / 1.904; simultaneous+tol 1.046 / 2.243; batched+tol 1.188 / 2.458; simultaneous at 200 iterations (9.4 / 9.8 s, below today's 10.8 / 12.1 s) 0.911 / 1.849. | **Dropped.** Flop 3 is worse in every variant, so "no worse than today" fails. Cause: the INT8 model's outputs depend on what else is in the batch (batched alternating is the same algorithm as per-leaf, yet strategies differ by mean 0.008, max 0.53), and flop 3's score swings with tiny leaf changes (per-leaf with symmetry collapse off scores 1.556 instead of 1.294; batched 1.740). Retest simultaneous updates on the step 9 suite of 50–100 flops with the v2 student before deciding again: two flops cannot resolve a 0.1–0.3 point change. |
| E3 | Iterations to reach 0.35% pot (checked every 10, cap 400): DCFR mean **116** (43 of 44 spots reach it), PCFR+ mean **206** (38 of 44). PCFR+ needed more iterations on 40 spots, never fewer. On a small unit-test spot PCFR+ was about 3x worse than DCFR at every checkpoint from 25 to 200 iterations; discounted variants (PDCFR+ alpha 1.5, or 2.3 with gamma 5) did not close the gap. River benchmark not run: the turn result misses the bar by a wide margin. | **Dropped.** |
| E4 | Not run. The shipped `onnxruntime.dll` is a CPU build (it lacks the DirectML entry point). Needs: `Microsoft.ML.OnnxRuntime.DirectML` (1.24.4, MIT) in place of the CPU DLL, `DirectML.dll` from `Microsoft.AI.DirectML` (1.15.4; proprietary Microsoft licence that allows redistribution only inside our app, Windows only, notices kept, no stand-alone redistribution), and the `ort` `directml` feature. | **Waiting for the owner's yes** to download and ship those two DLLs. |
| E5 | Main-thread cost of an exact-mode desktop turn solve before Rust starts (Node, three boards, about 560 combos per range, menu 33/75% with one raise): session build 98–218 ms plus request and JSON 227–336 ms, **total 326–504 ms**; payload about 0.31 MB (grows with range width). The client builds this on the UI thread. | **Worth it** (removes a 0.3–0.5 s UI stall per solve). Not built here: it is step 10 and changes the engine API (owner's yes first). |
| E6 | First-iteration minus later-iteration time (all-in matrix build): 3.6 ms (115 combos), 10.2 ms (313-combo single-raised-pot union), 111.6 ms (all 1,176 combos), against about 10 s for a 100-iteration flop solve: 0.04–1.1%. | **Dropped.** Setup is far below the 10% bar. |
| E7 | Not run: no v2 teacher exists yet (Colab step 3). | Open. |

## 3d. Preflop: what a hand collects after the flop (2026-12-23, `AL-29`)

The first tables (v1) weighed equity by assumed factors and let a squeeze push every caller out. Version 2 solves pots with up to three players to a flop and shares each pot by equity plus a **measured** correction (`crates/riverline-solver/src/pot_share.rs`).

**Measurement.** `src-tauri/examples/realization_check.rs` solves random flops with the app's own flop solver for six pot types (single raise at 30, 100 and 140 bb, a caller in position, two re-raised pots) and records what every hand class collected in both seats. Three rounds of 24, 40 and 72 flops with their own seeds are in `tools/pot_share_measurements/`; `tools/fit_pot_share.py` fits them and writes the tables.

**What the first fit got wrong.** It had one figure per hand for every spot. On unseen flops the totals looked good, but small pairs calling from the big blind were 15% of the pot too low, so the solved big blind always re-raised 22 against a button open. A deeper look also ruled out the stack as the cause. Now each seat has its own table at a shallow and a deep stack; one player's gain is still the other's loss, so two-player pots are shared exactly (tested to 1e-6).

| On flops the fit had not seen | Equity alone | One figure per hand | Per seat and depth (used) |
|---|---|---|---|
| Held hands off by, % of the pot (mean of the rounds) | 10.8 | 4.9 | 5.0 |
| 22 to 55: error in one direction, all rounds pooled | not measured | 4.6 | 2.5 |
| The same, calling from the big blind at 100 bb | not measured | 14.6 | 4.7 |

**Tables.** 150 trees (2, 3, 6 and 8 players; cash with and without rake, big-blind ante), 800 iterations, one `c7g.16xlarge` for about 12 minutes including the build. A look at a few hands of an outside reference (6-max 100 bb, 5% rake; read only, nothing fitted to it or stored) as a sanity check:

| Spot | Ours | Reference |
|---|---|---|
| BB against a BTN open: fold / call / raise | 56.9 / 27.0 / 16.1 | 53.7 / 32.7 / 13.6 |
| BTN after an SB re-raise: folds | 61.4% of its opens | about 60% |
| 22 in the BB against BTN | calls | calls |
| T9s in the BB against BTN | re-raises | re-raises |

Known limits: the big blind re-raises somewhat more and calls somewhat less than the reference; three-player pots use two-player corrections (an assumption); three-way equity ignores that two opponents never hold the same card, which loses up to 1.6% of such a pot; between solved depths of 15 and 30 bb, answers to a re-raise can be about 10 points off because the raise sizes change there.

## 3e. Speed measured cleanly (2026-12-22)

Ultra 9 185H (22 threads), release build, otherwise idle, outside the app window: the app's own JavaScript built the turn and river requests, the Rust cores solved them; flop by `bench_flop_ort` with the C2 int8 model, `golden_v2`.

| Street | Time | Notes |
|---|---|---|
| Flop | 34 to 35 s (3 runs) | 150 iterations (what the app runs), 228 to 232 ms each, 8 threads; R = 149. An earlier 23 s here used 100 iterations |
| Turn | 19.5 s, 7.1 s, 3.2 s | single-raised 97.5 bb, 3-bet 90 bb, 30 bb behind; to 0.3% pot; 17 to 38 ms per iteration; exploitability checks are about 23% of the time |
| River | under 0.3 s | to 0.2% pot |
| JavaScript side | about 0.1 s at most | tree, payload of 0.2 MB, unpacking |

The earlier "1 to 3 minutes" was taken with another solve running. Flop iterations cannot be cut as they are: 50 against 100 changes the top root action for 5 to 13% of hands, and 100 against 200 still for 1 to 7% (44 s at 200). Not measured: the split between model and CFR time in the flop, a weaker PC.

In the desktop app (2026-12-23, release, one BTN against BB hand, button pressed as the hand opened): flop about 56 s, river under 1 s. The turn took about 30 s on the first run (read from CPU time, not timed on its own) and 1 s when Rust still held it. Once solved, flop, turn and river each answered in 0.1 s, and leaving Review mid-solve dropped the app's CPU to zero. Why the app's flop is slower than the benchmark's is not known (another board and ranges, or the app itself).

### Flop speed, first pass (2026-12-23)

The model was 97% of the flop time. A pass through the tree needs about nine leaf calls whose inputs are all fixed before the first one runs, so the solver now asks for them together and the app keeps several copies of the model to answer side by side (`model_workers` in `src-tauri/src/onnx_slot.rs`: 5 copies on 3 threads each on this machine). Strategies are byte-identical to the old build on golden flops 0, 1, 3 and 7.

| Flop 0, 150 iterations | Median of 5 runs | Peak memory |
|---|---|---|
| Old: 1 copy, 8 threads | 26.5 s | 170 MB |
| 3 copies, 4 threads | 20.2 s | 300 MB |
| 5 copies, 3 threads (chosen) | 18.5 s | 430 MB |
| 9 copies, 2 threads | 17.3 s | 680 MB |

Another test suite was running on one core and timings moved a lot between runs (the old build 26 to 35 s), so runs were alternated. In the desktop app the same hand's flop went from about 56 s to about 38 s (one run each); the turn took about 37 s on that run, river under 1 s. Only this machine is measured.

### Turn speed (2026-12-23)

The turn solve now weighs its passes differently (DCFR beta 0.5 and gamma 3 instead of 0 and 2) and still stops at 0.3% of the pot. The recorded test hand went from 32.5 s to about 11 s with the same answer.

It was also checked against a second, independent solver (the open-source `postflop-solver`, run outside this repository for comparison only, never shipped or linked) with the same ranges, sizes and stacks. The number is what our mix gives up against that solver's own values, in percent of the pot, for each player:

| Turn spot | Ours | The other solver's own mix |
|---|---|---|
| Short stacks | 0.028 / 0.028 | 0.019 / 0.020 |
| 3-bet pot | 0.027 / 0.012 | 0.019 / 0.009 |
| Single raised | 0.023 / 0.009 | 0.018 / 0.006 |
| K94 then 2 (bug 76) | 0.011 / 0.010 | 0.000 / 0.006 |

The big turn bet of bug 76 is confirmed: with A♠K♦ the other solver also always bets 125% (worth 12.97 bb, against 12.86 for 75%, 12.64 for 33% and 12.50 for a check).

**Stopping sooner (2026-12-24, `AL-30`).** Turns now stop at 1% of the pot instead of 0.3%. Measured by `bench_turn` (`crates/riverline-solver/examples`) on six turns nobody bet the flop on, the biggest trees the app asks for, with ranges from the preflop solver; seconds leave out the exactness checks. "Gives up" is the first decision against a solve to 0.1%, in percent of the pot; "mix" is how far the frequencies are from it.

| Turn | 0.3% | 1% | Gives up at 1% | Mix at 0.3% / 1% |
|---|---|---|---|---|
| BTN and BB, 876 then T | 28.4 s | 14.6 s | 0.066 | 4 / 10% |
| BTN and BB, K94 then 7 | 27.7 s | 16.0 s | 0.025 | 0 / 1% |
| BTN and BB, A72 then 2 | 25.9 s | 13.7 s | 0.163 | 3 / 7% |
| BTN and BB, Q83 one suit then A | 27.2 s | 11.2 s | 0.086 | 0 / 3% |
| SB and BB, AQJ then 4 | 22.8 s | 10.1 s | 0.130 | 11 / 21% |
| BTN and BB, K72 then 7, 40 bb | 16.9 s | 8.0 s | 0.114 | 6 / 17% |

2% would take 6 to 12 s and give up 0.08 to 0.39%.

**Hands that play the same river are solved once (2026-12-24, `AL-37`).** The turn solve waited for memory, not for the processor: 22 threads were only 1.5 times as fast as 4. Now, on each river, hands with the same ranks and strength share one strategy, apart from the suit that can still be a flush. About 1,080 hands become 160 to 340. Who blocks whom is averaged inside a group. Mirror-image river cards are also solved once in the app, and the solver guesses when it is worth measuring again. The loss it stops on, and shows, is still measured with every real hand.

Measured by `bench_turn` on the owner's machine, stopping at 1% of the pot. Before is the previous solver on the same day, with its checks. "Gives up" and "mix" are against a solve to 0.2% that keeps every hand apart.

| Turn | Before | Now | Now, 4 threads | Gives up | Mix |
|---|---|---|---|---|---|
| BTN and BB, 876 then T | 14.8 s | 2.4 s | 4.2 s | 0.089 | 8% |
| BTN and BB, K94 then 7 | 17.1 s | 2.7 s | not run | 0.028 | 1% |
| BTN and BB, A72 then 2 | 14.8 s | 2.8 s | not run | 0.168 | 6% |
| BTN and BB, Q83 one suit then A | 11.2 s | 4.8 s | not run | 0.094 | 3% |
| SB and BB, AQJ then 4 | 10.4 s | 2.7 s | 3.6 s | 0.204 | 14% |
| BTN and BB, K94 two suits then 7 | not run | 4.2 s | not run | 0.028 | 1% |
| The same with four times the flush draws | not run | 4.6 s | not run | 0.020 | 0% |
| BTN and BB, T85 two and two then 3 | not run | 5.0 to 6.7 s | 8.9 s | 0.065 | 5% |
| BTN and BB, K72 then 7, 40 bb | 7.9 s | 2.3 s | not run | 0.150 | 14% |

What the grouping itself costs shows when it runs on to 400 passes: 0.00 to 0.08% of the pot on most turns, 0.23% with two suits on the turn and 0.43% with two and two. A solve asked for less than about 0.7% on those boards would run to its pass limit; the app asks for 1%. The times are the solver alone, not the button in the app window.

### Turn bet sizes on twelve spots (2026-12-23)

Ranges came from our own flop solves and the app's own code built each request; the outside solver answered the same trees. "Gives up" is what our mix loses against that solver's values, in percent of the pot, first player / second player.

| Turn | Ours gives up | Its own mix | Our time |
|---|---|---|---|
| 3-bet pot, A72 then J, flop bet called | 0.046 / 0.083 | 0.039 / 0.042 | 1 s |
| 3-bet pot, Q63 then K, flop bet called | 0.014 / 0.028 | 0.012 / 0.025 | 2 s |
| BTN and BB, 876 then T, checked through | 0.041 / 0.018 | 0.023 / 0.016 | 23 s |
| BTN and BB, 876 then 2, bigger flop bet called | 0.003 / 0.017 | 0.000 / 0.012 | 8 s |
| BTN and BB, K94 then 7, checked through | 0.010 / 0.005 | 0.006 / 0.004 | 24 s |
| BTN and BB, K94 then Q, flop bet called | 0.010 / 0.015 | 0.000 / 0.006 | 10 s |
| BTN and BB, Q83 one suit then A, flop bet called | 0.002 / 0.021 | 0.000 / 0.016 | 13 s |
| 20 bb, QT6 then 2, flop bet called | 0.025 / 0.037 | 0.011 / 0.027 | 3 s |
| 40 bb, K72 then 7, flop bet called | 0.036 / 0.179 | 0.029 / 0.133 | 10 s |
| SB and BB, AQJ then 4, checked through | 0.025 / 0.032 | 0.017 / 0.017 | 24 s |
| SB and BB, AQJ then 3, flop bet called | 0.026 / 0.026 | 0.013 / 0.014 | 12 s |
| UTG and BB, AK5 then 5, flop bet called | 0.029 / 0.013 | 0.019 / 0.010 | 8 s |

No size is systematically too big or too small: where the mixes differ, the options are worth nearly the same. Checked at each player's first turn decision only (the second player after a check); the values include all later play.

### Flop passes (2026-12-23)

Sixty passes weighted beta 0.5, gamma 5 replace 150 weighted 0 and 2. Scored on the ten exactly solved flops (`data/flop_verdicts/values_flop*.txt`, `tools/flop_verdicts.py`), as the value the mix gives up in percent of the pot:

| Passes | All decisions | First decision | Worst flop |
|---|---|---|---|
| 150, old weights | 0.314 | 0.316 | 0.469 |
| 60, gamma 3 | 0.298 | 0.325 | 0.436 |
| **60, gamma 5 (used)** | **0.282** | **0.301** | **0.426** |
| 40, gamma 5 | 0.348 | 0.420 | 0.538 |
| 400, old weights | 0.266 | 0.263 | 0.441 |

So the answer is a little better in 40% of the time. What remains comes from the network, not from the number of passes. On a wide BTN against BB flop (743 hands) 60 passes take 17.9 s on this machine; about 240 of the 280 ms of a pass are the network.

### Two-part network (2026-12-23, `AL-27`)

A flop solve asks about the same 49 turn boards thousands of times; only the ranges and the stack change. `tools/train_turn_split.py` puts everything about the board into an encoder that runs once per solve and leaves a small part (three blocks of 1,024) for every pass. Distilled from the same teacher on 160,000 spots' boards and ranges with fresh combinations, 87.7M rows, 140 minutes on one A100.

| | Old: `C2_student_1536x6` | New: `C3_split_1024x3` |
|---|---|---|
| Files | 64.6 MB | 13.5 MB |
| Error on 96 exactly solved turn spots, 8-bit | 2.68% of the pot | 2.13% (1.51% before 8-bit) |
| Ten golden flops, given up, all decisions / first / worst flop | 0.282 / 0.301 / 0.426% | 0.247 / 0.309 / 0.306% |
| Eleven realistic flops against the outside solver, all / first | 0.162 / 0.083% | 0.122 / 0.096% |
| Time on those eleven, average | 13.6 s | 8.2 s |
| Action values off by, middle case / worst tenth | 1.64 / 12.6% | 1.50 / 11.0% |
| "Clearly worse" calls that were fine / real errors caught | 6.8 / 84.1% | 4.1 / 86.5% |

The first decision is level or slightly worse; everything after it is better, and it takes 40% less time. The 8-bit version scored as well as the full one on the eleven flops, so the small one ships.

**Ship gate (step 9 and `AF-6`: median at most 1.0%, worst at most 3.0% of the pot).** Ten golden flops, the network's flop strategy locked and every turn and river solved exactly (`golden_flop --iters 80 --lock-strategy`, leaf tolerance 0; flop 9 was also run at 150 and moved by under 0.01). The step asks for 50 to 100 flops; ten were run.

| Flop | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | Median | Mean |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Old, % of the pot | 0.567 | 1.461 | 0.918 | 0.474 | 1.579 | 0.607 | 1.262 | 1.106 | 0.573 | 0.178 | 0.76 | 0.87 |
| New | 0.515 | 0.560 | 0.779 | 0.275 | 0.780 | 0.390 | 0.742 | 0.711 | 0.477 | 0.334 | 0.54 | 0.56 |

Known weakness: the "unlike the training data" score passes its threshold (99th percentile of training-like situations) on 2 to 48% of a solve's rows, against 1 to 7% before, so the stored `trust` value reads `out_of_distribution` for most real flops. On eleven flops it said little about the real error for either network (rank correlation 0.35 and 0.26). The threshold was left as measured, not raised to silence it, and nothing on screen depends on it.

### Asking the network less (2026-12-23)

Equal suits stay equal: mirror-image hands share one value, so flops with interchangeable suits no longer fall back to all 49 turn cards. One question covers both players, and small range changes wait. 120 passes instead of 60, in about half the time: ten exactly solved flops from about 5.5 to 2.9 s, deep stacks from 7.0 to 3.7 s, value given up from 0.229 to 0.214% of the pot, first decision from 0.272 to 0.230%.

### Fewer rounds for the flop (2026-12-25)

60 rounds, not 120. Exact scoring of four flops with the shipped network, % of the pot lost (30 / 45 / 60 / 120 rounds): flop 0 1.92 / - / 0.52 / 0.36; flop 1 0.60 / 0.39 / 0.43 / 0.36; flop 4 0.67 / 0.30 / 0.37 / 0.18; flop 16 (the hardest tried) 1.90 / 1.27 / 0.73 / not run. So 60 costs about 0.1 to 0.2% of the pot and stays under 1%. Single hands are no sillier: on eight flops, the share of hands whose mix gives up over 5% of the pot by the solver's own values was 9.7% at 60 and 6.7% at 120, over 15% was 0.9% and 1.2%. Solve time on this laptop, measured under load: 6.1 s at 60 against 8.5 s at 120.

### Learning from the questions flops really ask (2026-12-23)

**Cause of the weak flops.** On 442 and 888 the shipped network lost 1.98 and 1.75% of the pot. Its training spots were made up, with wide ranges; a real flop solve also asks about very narrow ones. On 600 recorded questions, solved exactly, it was off by 4.61% of the pot (worst tenth 15.4%), against 1.51% on made-up spots; under about 20 hands it was off by 9.4%. Its teacher was worse there (24.3%), so more distillation could not help.

**Fix.** Record the questions (`leaf_questions.rs`), solve them exactly on AWS (`SPOTS_OBJECT`), and train both networks on those answers next to the old data (`train_turn_split.py --exact`).

**8-bit packing.** The pass part's first layer (`/in_proj/`) alone cost about 0.3% of the pot in 8 bits. It now stays in 32 bits: 2.4 MB more, no measurable time.

**Scoring.** `MODE=gate` in the spot worker scores flop strategies exactly on one 64-core machine; three flops scored both there and on the owner's machine agree within 0.002.

**Result (2026-12-24, `AL-35`): `C4_split_1024x3` ships.** 39,079 steps, 30.0M rows, 105 minutes on one A100. Off by 2.08% of the pot on recorded questions (worst tenth 4.68%) against 4.85% (15.45%) for `C3`, and 1.67% against 1.95% on made-up spots, both as packed. Solve time is the same: 1.6 to 3.8 s on the 18 test flops. Files 15.9 MB.

What the flop strategy loses against perfect play, % of the pot, turns and rivers exact:

| Flop | Before | Now |
|---|---|---|
| A72 | 0.595 | 0.280 |
| JT7 two-tone | 0.535 | 0.366 |
| KK4 | 0.695 | 0.341 |
| Q83 one suit | 0.310 | 0.058 |
| 876 | 0.795 | 0.243 |
| KQ9 two-tone | 0.461 | 0.133 |
| 952 two-tone | 0.764 | 0.346 |
| TT3 | 0.498 | 0.553 |
| A72 short | 0.439 | 0.202 |
| JT7 short | 0.290 | 0.111 |
| AK5 | 0.747 | 0.310 |
| J73 one suit | 0.284 | 0.049 |
| 654 two-tone | 0.695 | 0.148 |
| AA9 two-tone | 0.190 | 0.416 |
| 442 | 1.981 | 0.182 |
| 888 | 1.745 | 0.112 |
| K72, deep | 0.914 | 0.346 |
| QJ9 two-tone, deep | 0.628 | 0.463 |
| **Average / worst** | **0.698 / 1.981** | **0.259 / 0.553** |

**Faster flops (2026-12-24), scored on the same 18:** .380 .357 .323 .161 .184 .198 .392 .684 .169 .080 .305 .168 .165 .320 .207 .197 .466 .333 (table order), average 0.28, worst 0.68 (TT3). On the owner's PC one solve takes 1.6 to 2.4 s (A72, short A72, 442, deep K72). Accepted: no flop loses more than 1%.

Better on 16 of 18, worse on TT3 and AA9. The recorded training questions cover flops of the same kinds, so this is not a test on unseen kinds of flop. Value given up on the ten golden flops: 0.170% of the pot over all decisions (was 0.214), 0.157% at the first (0.230), worst flop 0.266% (0.339). Not measured again: the eleven flops against the outside solver, how far single action values are off, and how often the "unlike the training data" score passes its threshold.

## 3f. Multiway 3-player river & limp-pot preflop measurements (2026-12-25)

**3-player exact river (`bench_river_three 200`, `--release --features parallel`, owner's PC):**

| Spot | Hands (P0/P1/P2) | Memory | Time to <=1% max-gain | 200-pass time & max-gain |
|---|---|---|---|---|
| raised, dry | 362 / 239 / 186 | 1.3 MB | 0.22 s (150 passes) | 0.28 s, 0.285% |
| raised, paired | 366 / 240 / 189 | 1.2 MB | 0.09 s (75 passes) | 0.28 s, 0.177% |
| raised, flush | 341 / 230 / 181 | 1.2 MB | 0.07 s (50 passes) | 0.29 s, 0.086% |
| raised, short stack | 331 / 215 / 169 | 0.8 MB | 0.05 s (50 passes) | 0.25 s, 0.049% |
| limped, straight | 868 / 498 / 498 | 3.2 MB | 0.45 s (150 passes) | 0.60 s, 0.417% |
| limped, dry | 899 / 496 / 496 | 3.2 MB | 0.19 s (75 passes) | 0.54 s, 0.123% |
| 3-bet pot | 57 / 89 / 52 | 0.2 MB | 0.02 s (50 passes) | 0.13 s, 0.045% |

**Limped-pot preflop prototype (`preflop_solve --players 6 --stack 100 --allow-limp --iters 400`, after fixing caller cap in `actions_for`):**
- 2-way: 1,146 nodes, 7.0 s, 0.0033 bb/hand exploitability (UTG 78.8% fold / 10.7% limp / 10.5% raise; BTN 48.9 / 14.5 / 36.6; BB vs SB limp 48.1% check / 51.9% iso-raise).
- 3-way: 27,352 nodes (vs 57,689 before fixing the caller cap).

## 3g. Exact 3-player turn feasibility benchmark & E5 JS turn prep (2026-12-26)

**3-player Turn->River feasibility (`bench_turn_three`, `--release --features parallel`, turn menu 50%/AI, river menu 33%/75%/AI, `raise_cap=1`, owner's PC):**

| Spot | Turn nodes (decisions / leaves) | 1 river leaf (RAM, 100 passes, max-gain) | Full 48-river 3-way turn estimate (RAM / 100-pass serial equiv) |
|---|---|---|---|
| raise + 2 callers (dry, `Ks8d3c5h`, 15 bb) | 148 (63 / 31) | 1.34 MB, 0.16 s, 0.98% pot | 1,988 MB / ~241 s (~20–30 s parallel) |
| raise + 2 callers (two-tone, `Qh9h4c6d`, 15 bb) | 148 (63 / 31) | 1.33 MB, 0.14 s, 0.65% pot | 1,978 MB / ~211 s (~20–30 s parallel) |
| limped 3-way (connected, `8c7d6h2s`, 4.5 bb) | 148 (63 / 31) | 3.33 MB, 0.28 s, 3.16% pot | 4,953 MB / ~420 s (needs grouping or neural leaf) |
| 3-bet 3-way pot (`Ac8h4d9s`, 45 bb) | 97 (42 / 10) | 0.23 MB, 0.07 s, 0.19% pot | 112 MB / ~36 s (~3–5 s parallel) |

**Conclusion for Phase 6B:** Exact 3-player 3-bet turns fit comfortably in desktop RAM (`112 MB`) and time (`~3–5 s` parallel). Wide-range SRP and limped 3-way turns exceed `2–5 GB` RAM ungrouped across 48 rivers, confirming that either river-leaf hand grouping (`RiverGroups`) or a compact neural river/turn leaf value network is required before shipping general 3-way turn solving on desktop.

**Experiment E5 (`solvesElsewhere: true` JS turn setup elimination):**
- Skipping the redundant 48-river 7-card evaluations, sorts, `RiverComboContext` allocations, and `O(48 * R^2)` normalization loop in `engine/solver/turn-subgame.ts` when delegating to the native Rust solver reduces desktop Turn solve UI-thread prep from ~326–504 ms down to `< 10 ms` with identical Rust inputs.

## 4. Rules

- Never mix pre-`F5` and post-`F5` labels in one training run.
- Every new dataset gets a disjoint seed range, recorded in this table before it starts.
- All v2 data uses `--iters 150 --target-expl 0.35` so labels share one noise level.
- A number goes into this file only with the run or file it came from.
