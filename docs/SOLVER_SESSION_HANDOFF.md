# Solver audit session: what happened, what we found, what it means (2026-12-12 to 2026-12-13)

Read this first when resuming solver work. It is the single summary of a long audit-and-build session. Details live in the documents listed in section 10.

Evidence tags: **[owner]** a number the owner measured or ran (Colab, desktop); **[measured]** run on the audit laptop (Intel Core Ultra 9 185H) in this session; **[code]** read from the repository; **[web]** found online on 2026-12-12; **[model]** arithmetic or forecast, not a result; **[judgement]** an opinion.

Branch: `feat/solver-audit-fixes` (pushed to `origin`, not merged to `main`, no pull request opened). Base: `daf7149`. Six commits:

| Commit | What |
|---|---|
| `5a8538b` | Audit fixes: flop loop, datagen, desktop commands, model slot, export tools, docs |
| `6864f4b` | Ambitions and competition analysis, plus the research check |
| `891d8bf` | Rake-aware data and training, DeepSets teacher, distillation, notebook, spend plan |
| `25b0cdc` | Results log: DeepSets 1.80% vs flat 3.38% |
| `5c8df51` | INT8 variants that keep input/output layers FP32 |
| `d9658ad` | Lightweight INT8 script, 0.25% pot threshold, INT8 result logged |

`src-tauri/gen/` is untracked Tauri build output. Do not commit it.

---

## 1. The short version

1. **The approach is sound.** A neural value network for the turn plus exact solving of the flop betting and the river is how the market leader (GTO Wizard) builds its custom solves, and it is what Riverline is building. It is not a toy.
2. **The first free experiment already beat the old plan.** A card-aware architecture (DeepSets) cut turn-oracle error from 3.38% to 1.80% pot on the same 105k shards at zero cash cost. That is worth roughly 8x more training data in the flat model's terms.
3. **The shipped fast model keeps about half of that gain.** Distilled into the flat architecture the desktop runs: 2.57% (FP32) and 2.73% after a fixed INT8 export.
4. **What is still unknown is the most important number:** real flop exploitability. Every flop forecast is a forecast until measured.
5. **The owner chose a free-compute path** (no €60/month rental). Slower, but it spends nothing.

---

## 2. What the owner decided

- **Free for everyone, indefinitely, but no open weights.** Models stay encrypted. Honest limit (explained to the owner): any model that runs on a user's machine can be extracted by a determined user; encryption plus a custom format plus watermarking plus license terms only raises the bar. Only server-side inference prevents extraction, and that conflicts with "offline, nothing leaves the device" in `AGENTS.md`.
- **Every setting should be possible in any mode.** Answered with a capability contract: each request is routed to the best engine (exact, then neural, then translated) and labelled Exact, Verified, Estimated or Unavailable. Never silently wrong.
- **Quality bar:** "good enough to teach correct play and beat good players", not equal to GTO Wizard's 0.12%. The right metric is decision quality (does the top action match an exact solve, and how much EV is lost when it does not), not exploitability.
- **Rake:** wanted. Implemented.
- **Spending:** not ready to commit about €60 per month. Wants the free path (credits, own PC, Colab units). The original budget was about $30-40 one-time plus about 585 Colab compute units.
- **Runtime:** wants a walkthrough; the recommendation is `ort` with INT8 (approval still pending, see section 8).

---

## 3. Research results

### 3.1 Published numbers (what the field reports)

| Source | Finding |
|---|---|
| GTO Wizard AI benchmarks [web] | Average flop "Nash distance" 0.12% of pot (April 2025 engine), 0.165% before, 0.21% in 2023. Reached 0.11% in 1 second on 2 cores and 8 GB RAM, versus PioSolver 0.23% after 81 minutes on 16 cores and 128 GB. Rivers solved exactly; later streets use neural networks plus lookahead. Pre-solved library target about 0.3% pot, up to 0.8% for rarer spots. |
| Supremus, Zarick, Pellegrino, Brown, Banister, 2020 [web] | Same method as DeepStack with far more data: training examples river 50M, turn 20M, flop 5M (DeepStack: turn 10M, flop 1M); each solved to 4,000 DCFR+ iterations. Turn validation Huber loss 0.010 vs DeepStack 0.026; flop 0.011 vs 0.034. Beat Slumbot by 176 mbb/g. Published on GTO Wizard's blog. |
| Kovarik et al., "Value Functions for Depth-Limited Solving" [web] | Exploitability depends "roughly linearly" on value-network quality. No published slope between Riverline's metric and flop exploitability exists, so the conversion factor remains a guess (0.3-1.0x). |

### 3.2 Price research (all [web], 2026-12-12, check before buying)

| Option | Finding |
|---|---|
| Google Cloud free trial | $300 credit for 90 days; trial accounts cannot raise quotas, so few vCPUs at once |
| Azure for Students | $100 credit, no card, through the GitHub Student Pack |
| DigitalOcean student credit | Ended August 2026 (older guides still list it) |
| Oracle Always Free Arm | Docs say 4 cores / 24 GB; reports say halved to 2 / 12 in June 2026 |
| Hetzner server auction, 8-core Ryzen | about €46-60 per month |
| AWS spot, Graviton `c7g.16xlarge` | about $0.50-0.64/hour; AMD `c7a.16xlarge` about $0.86-1.03/hour |
| Vast.ai | No reliable CPU-only price found |
| Colab units | $10 per 100 units; third-party table: T4 1.19, L4 1.71, A100 40GB 5.40 units/hour; default CPU runtime 0.08 units/hour |

---

## 4. Measurements

### 4.1 Owner runs (Colab A100, existing 105,198 `golden_v1` spots, 1,000-spot 400-iteration validation, 60 epochs)

| Model | Params | val wMAE (% pot) | Worst 10% | R-squared |
|---|---|---|---|---|
| Previous flat 1536x6 (legacy projection) | 36.6M | 3.570 | 10.44 | 0.9687 |
| **A**: flat 1536x6, corrected projection | 36.6M | 3.378 | 10.51 | 0.9742 |
| **B**: DeepSets (width 128, 2 rounds) teacher | 0.32M | **1.798** | **4.43** | **0.9982** |
| **C**: flat student distilled from B (3 synthetic rows per real row) | 36.6M | 2.570 (FP32 export: 2.590 on 500 spots) | 6.16 | n/a |

Breakdown (A vs B): realistic ranges 1.577 vs 1.070; node-lock 2.328 vs 1.437; random recursive 7.081 vs 3.251 (hardest slice); SPR under 1: 2.914 vs 1.523; SPR 6+: 4.201 vs 2.250; by texture B: monotone 2.08, paired 1.75, rainbow 1.90, two-tone 1.74.

Note: A's gain over the previous run (3.570 to 3.378) may partly come from training length rather than the projection fix.

INT8 on the student (500 held-out spots):

| Variant | wMAE | vs FP32 |
|---|---|---|
| FP32 | 2.590 | n/a |
| INT8 default | 9.765 | +7.175 |
| INT8 per-channel | 9.807 | +7.217 |
| **INT8 keep_edges** (input and output layers FP32) | **2.734** | **+0.144** |

The cause: the input layer mixes normalized reaches (typical 0.002) with scalars up to about 2-5, so a per-tensor 8-bit scale rounds the reaches to zero. The old INT8 file in `models/` may have had the same problem (an early 100-spot smoke test scored it about 6% against the owner's reported 3.57% FP32; cause not confirmed).

### 4.2 Audit-laptop measurements [measured]

- Datagen on the laptop: 0.38 spots/s (`golden_v1`, 200 iterations), mean exploitability 0.651% pot (matches the owner's 0.645%). `rich_v1` (two bet sizes) costs 2.0x per spot (0.19 spots/s). Adaptive stopping (`--target-expl 0.7`, 400 cap): mean 150 iterations on 10 spots.
- ONNX Runtime, 36.6M-parameter model, batch of 49 turn cards, 8 threads (random weights; timing does not depend on weights): FP32 13.5-15.7 ms; fully INT8 4.9-5.4 ms; INT8 with FP32 edges 7.7 ms.
- `tract` (current desktop runtime) on the same model: FP32 112 ms; INT8 3,979 ms (about 700x slower than ONNX Runtime; unusable).
- Zero-sum identity: on 100 real labels the old projection weights missed the pot identity by a mean 1.1% and a maximum 6.9% of pot; valid-opponent weights are exact (error 0). Re-projecting the old INT8 model's outputs post hoc gained only 0.04%, so the benefit needs a retrain (confirmed by A: about 5% lower error).
- Raked labels sum exactly to 1 minus the rake taken (checked on 12 raked spots).
- Rake-free datagen output is byte-identical to the pre-change generator for the same seeds (10 of 10 records, then again with the rake option added).

### 4.3 Tests run [measured]

| Check | Result |
|---|---|
| `cargo test --release` for `riverline-solver` | 10 passed |
| `cargo test` for `src-tauri` (desktop) | 18 passed, including a Python-written `.rlm` opened by Rust and a real ONNX file served at batch 49 |
| wasm32 release build | clean |
| `npm run typecheck` | clean |
| Python smoke tests: train (flat and DeepSets), distill, export, pack, validate, quantize on tiny models | pass; parity about 1e-7 |
| Not run | `npm test`, `golden`, `check:raw`, `audit:layout`, `audit:theme` (only one TypeScript type changed); the Linux datagen script; any real-model flop test |

---

## 5. Code and tooling changes (what exists now)

- **Flop solver** (`crates/riverline-solver/src/flop.rs`): one oracle call serves both players; optional per-leaf cache with a reach tolerance (default 0 = bit-exact legacy; savings only appear once a tolerance above 0 is validated against exact solves); cooperative cancel; non-finite output rejected; out-of-box and OOD counters; raked solves allowed only when the model was trained with rake.
- **Datagen** (`examples/datagen.rs`): resumable ordered shards (`--shard-size`), crash-safe single file, adaptive stop (`--target-expl`), SPR/pot range flags, `--rake cash`, `golden_v2` tree (33/75/125% + all-in), run manifest.
- **Desktop commands** (`src-tauri`): request validation, byte-fingerprint cache keys (the old 64-bit hash ignored bet sizes), per-solve cancel flags, model file-type check, panic no longer aborts the app, `RLM2` container with authenticated metadata, symbolic tract batch with a load-time self-test, optional in-graph OOD output, `trust` field in the flop response (`estimated` / `out_of_distribution` / `uncharacterized`).
- **Training** (`tools/train_turn_mlp.py`): corrected zero-sum projection with a rake head; `--arch deepsets`; OOD statistics now saved (before, they were computed and discarded).
- **New tools:** `distill_turn_student.py`, `validate_turn_model.py`, `quantize_turn_onnx.py` and `int8_quantize.py`, `datagen-cloud.sh`, `make_test_onnx.py`. `export_turn_onnx.py` and `pack_model.py` extended; notebook `riverline_colab.ipynb` rewritten for the experiments.

---

## 6. Mistakes and corrections along the way

- Early on I ran validation on the audit laptop, which the owner had not asked for; the owner trained on their desktop. The 6% smoke-test figure used a different spot set and the INT8 file, and does not contradict the owner's 3.57%.
- I said the leaf cache would roughly halve oracle calls. It does not at the default setting; only a validated tolerance above 0 saves calls.
- My first competitor forecasts were too pessimistic. The research check showed the method matches the market leader's, and I had under-counted free compute. The flop forecasts (section 7) are still unmeasured.
- The first INT8 "exclude the input layer" did nothing: ONNX Runtime renames `Gemm` nodes to `<name>_MatMul` before quantizing. Fixed and verified.
- A cheaper showdown loop I tried gave no measurable speedup and was reverted.
- I recommended about €60 per month for a Hetzner box; the owner declined. The free path replaces it.

---

## 7. Conclusions and what they mean for the project

**What the research yielded**
1. The method is validated by the market leader's published results; the gap to them is data and engineering, not a ceiling. Supremus used roughly 200 times more turn data (20M vs about 105k spots) and its network error halved DeepStack's.
2. Architecture is a bigger lever than raw data at this stage. A card-aware, permutation-sharing network gave 1.88x lower error than a 36M-parameter flat network with 100x fewer parameters, for free.
3. Distillation transfers part of that gain to the model the desktop can run fast, and it makes cheap GPU-generated synthetic inputs a substitute for expensive CPU-solved labels. The student kept about half the gain (2.57% vs teacher 1.80% vs flat 3.38%).
4. INT8 is usable only if the input and output layers stay in floating point. `tract` cannot run INT8 at all, so INT8 requires `ort`.
5. Exploitability is the wrong bar for "teach correct play". Decision agreement and the EV lost on a miss are the right ones, and they are cheap to compute against exact solves.

**What it changes**
- The plan moves from "buy data volume with $30-40" to "architecture, distillation, free compute, and a measured flop benchmark". The $30-40 budget was always too small for the originally planned dataset (about 100-330k `golden_v2` spots, not 750k-1.2M).
- Forecast with ordinary data growth [model]: turn error about 1.8-2.7% today, about 0.9-1.4% with a few million spots and the DeepSets teacher; flop exploitability about 0.4-1.5% pot (conversion unmeasured), against 0.12-0.2% at GTO Wizard. That is in the range their library accepts for rarer spots and far better than most human play. The owner has accepted this as sufficient if decision quality holds.
- The product does not depend on the neural flop. Exact river, exact turn, push/fold, ICM and preflop anchors need no cloud money.
- Real gaps remain whatever happens: multiway postflop, ICM-aware postflop, bounty formats, and a precomputed library of solved spots.

**Risks that are still open**
- Real flop accuracy has not been measured. It is the single missing fact.
- The Rust desktop path has been tested only with small fixtures, never with the real student model end to end.
- Coverage: the training box is pot 4-40 bb and SPR 0.35-10; deep or large-pot flops flag as out of distribution until new data (`--spr-max 25 --pot-max 120`) is generated.
- Extraction of the weights remains possible (section 2).
- `golden_v2` cost per spot on the owner's desktop is unmeasured (laptop measured 2.0x for two sizes).

---

## 7b. How to continue (in order)

1. **Pull the branch** (`git checkout feat/solver-audit-fixes`) and read `docs/SOLVER_PLAN.md` section 6 (results log) and `docs/SOLVER_SPEND_PLAN.md`.
2. **Decide the free compute:** claim the Google Cloud trial and Azure for Students; check each account's real vCPU quota. Optional: the one-time AWS spot burst ($30-45) fits the original budget; the monthly Hetzner box does not.
3. **Lock the data schema and generate** with `tools/datagen-cloud.sh`: `golden_v2`, `--rake cash`, `--spr-min 0.3 --spr-max 25 --pot-max 120`, `--target-expl 0.7`, validation set with `--iters 400 --target-expl 0` at seed 9,000,000. Use disjoint seed offsets per machine (below 9,000,000).
4. **Measure the flop** (still missing): solve the golden flops with the teacher B on a GPU and compute exploitability, plus the decision test (top-action agreement and EV lost on a miss) against exact solves. This turns the forecast into a fact.
5. **Retrain** teacher B and student C on the larger set (notebook cells 4-7), export with `keep_edges` INT8, pack as `RLM2`.
6. **Approve `ort`** and wire the real student into the desktop flop path; run the real-model Rust test; surface the `trust` label in the UI.
7. **Independent of all of the above:** ship exact push/fold and ICM, full-hand range narrowing, preflop anchors with a named reference.

## 8. Open decisions for the owner

1. **`ort` (new dependency, DLL handling) for the desktop runtime.** Recommendation: yes. `tract` is 8x slower at FP32 and cannot run INT8.
2. **Key custody for `.rlm`:** integrity only, or licensing as well (needs a different design).
3. **Which free path to start:** cloud credits, overnight on the owner's PC, or the one-time AWS burst.
4. **Run the flop benchmark** (a few Colab units, about an hour). It was offered twice and not taken up; it is the only missing fact.
5. **Success metric wording:** suggested starting thresholds (flop exploitability median at most 1% pot and worst at most 3%; decision agreement high with average EV loss under 0.3% pot) are suggestions, not standards.

## 9. What is not done

Real flop benchmark; decision-test harness; on-policy range round (flop-derived turn ranges); `golden_v2` timing on the desktop; real-model Rust end-to-end test; `ort` integration; UI use of the `trust` field; byte-bounded solver cache; CSP tightening; multiway, ICM-postflop, bounty support; preflop anchors and push/fold live engines; the other npm gates.

## 10. Where things are

| Need | File |
|---|---|
| This summary | `docs/SOLVER_SESSION_HANDOFF.md` |
| Plan and results log | `docs/SOLVER_PLAN.md` |
| Money and compute prices | `docs/SOLVER_SPEND_PLAN.md` |
| Street-by-street feasibility, competition, research | `docs/SOLVER_AMBITIONS_AND_COMPETITION.md` |
| Original audit and answers to the 8 questions | `docs/SOLVER_SECOND_OPINION_AUDIT.md` |
| Weaknesses found in the code | `docs/SOLVER_AUDIT_ADDENDUM_WEAKNESSES.md` |
| Decisions | `docs/DECISIONS.md` section AF |
| Colab experiments | `tools/riverline_colab.ipynb` |
| Models on Google Drive (`MyDrive/Riverline/models`) | `A_flat_1536x6.*`, `B_deepsets_w128.*`, `C_student_1536x6.*` (+ `_int8.onnx`, `.manifest.json`, `.ood.npz`) |
