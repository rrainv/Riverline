# Solver plan from here (2026-12-12)

> Update (same day): rake is now supported end to end (`datagen --rake cash`, rake-aware projection, Rust accepts raked solves only with a raked model), a DeepSets teacher plus distillation into the fast flat student is available, and the money plan is in `SOLVER_SPEND_PLAN.md`. The owner's decisions: model weights stay private (encrypted, no open weights), every setting should be served (capability contract with tiers), the bar is "reliable enough to beat and teach most players" (about 1% pot flop exploitability or better), and the runtime comparison favours `ort` INT8 (approval still pending).

Supersedes the "Tier 1" cloud plan in the second-opinion handoff. Evidence and reasoning are in `SOLVER_SECOND_OPINION_AUDIT.md` and `SOLVER_AUDIT_ADDENDUM_WEAKNESSES.md`. Branch: `feat/solver-audit-fixes`.

## 1. What changed in the code (done, tested)

| Area | Change | Evidence |
|---|---|---|
| `flop.rs` | One oracle result serves both players; per-leaf cache with a reach tolerance (default `0` = bit-exact legacy behavior); cooperative cancel; finite-output check; rake guard (fails closed: the oracle is rake-free); out-of-box and OOD counters (`FlopNeuralStats`) | 6 new tests; `cargo test --release` 9 passed |
| `datagen.rs` | `--shard-size` (ordered, atomic, resumable shards), crash-safe single file (header count patched every 250), `--target-expl` adaptive stop, `--spr-min/--spr-max/--pot-min/--pot-max`, new `golden_v2` tree (33/75/125% + all-in), run manifest | 10-spot runs: resume skips done shards and redoes only a deleted one; new output is byte-identical to the old datagen for the same seeds (10/10 records) |
| Tauri commands | Every request validated before reaching the solver (lengths, card ranges, node indices, cycles, lock sizes, iteration cap); caches key on a full byte fingerprint (the old hash ignored bet sizes, terminal reasons, DCFR params, branch contents); per-solve cancel flags; model path must be `.onnx`/`.rlm`; `panic = "abort"` removed from the desktop release profile | 18 Rust tests pass, including fingerprint cases the old hash conflated |
| Model slot | `RLM2` container with authenticated metadata (abstraction, feature layout, trained SPR/pot range, spots, label iters, OOD threshold); tract batch dimension is now symbolic with a batch-of-3 self-test at load; optional `ood` second output; the flop command returns oracle calls, cache hits, OOD maxima and a `trust` field (`estimated` / `out_of_distribution` / `uncharacterized`) | Real ONNX fixture served at batch 49 with OOD output; a file packed by `pack_model.py` (Python) opens in Rust with its metadata |
| Training | Zero-sum projection weights fixed (`--zero-sum valid_opp`, default); raked shards rejected; the OOD detector's statistics are now saved (`.ood.npz`; before, they were computed and thrown away) | Model output satisfies the label identity to 4e-8 (legacy: up to 1.2e-2) |
| Export / pack / validate | Export adds the in-graph OOD output, a manifest, batch-4 parity, optional FP32 vs INT8 scoring on a real shard; `pack_model.py --manifest` writes `RLM2`; `validate_turn_model.py` reports error by range kind, SPR bucket and board texture | Tiny model: parity 3e-7, INT8 penalty reported |
| Cloud | `tools/datagen-cloud.sh`: native-CPU build, resumable shards, disjoint seed ranges | Windows build tested; the shell script itself not run on Linux |

Measured on this session (laptop, so only ratios and orders of magnitude carry over): `rich_v1` costs 2.0x per spot versus `golden_v1`; the INT8 model runs at about 0.09 ms per sample on ONNX Runtime; and on 100 datagen labels the old projection weights miss the pot identity by a mean 1.1% (max 6.9%) while the valid-opponent weights are exact.

## 2. What was deliberately not done, and why

- **No `ort` and no own matrix kernels.** A plain FP32 forward in safe Rust is roughly 10x slower than the INT8 ONNX Runtime path measured here, and `ort` is a new dependency (`AGENTS.md` section 6, owner decision). The runtime stays `tract` until the flop loop is measured with a real model. Decide after step 3 below.
- **No suit-isomorphic collapse of the 49 turn cards.** It is exact only when both ranges are invariant under the suit permutation; user ranges rarely are. A check-and-apply version saves little and adds risk.
- **No f32 DCFR loops.** Needs a profile first and an exploitability regression test; large edits to `river.rs` and `turn.rs`.
- **No `target-cpu=native` in a Cargo config.** It would leak into shipped builds. It lives in `tools/datagen-cloud.sh` only.
- **Cache is still bounded by entry count, not bytes.** Measure one turn core's footprint first.
- **CSP and `fs:default` untouched.** Tightening `'unsafe-inline'` risks breaking the Vite build; needs its own slice.
- **Key custody unresolved.** A key shipped to the user only obscures weights. Decide whether `.rlm` is for integrity (already provided) or licensing (needs a different design).
- **The retrain, the architecture experiment and the real-model flop benchmark have not run.** They need the owner's GPU shards and a trained checkpoint.

## 3. The plan, in order

Each step has a gate. Do not start cloud spend before gate 4.

1. **Re-baseline on the 105k shards ($0, Colab or desktop).**
   Retrain the 1536x6 model with `--zero-sum valid_opp` (default) and compare against the legacy-projection run. Score both with `tools/validate_turn_model.py` on `turn_val_400it.rtsd`.
   Gate: report error by range kind, SPR bucket and board texture. Keep `valid_opp` only if it does not lose.
2. **Architecture experiment ($0, about 5-15 Colab CUs; notebook cells 4-6).**
   Per-combo shared-weight encoder with equity-versus-range, rank-percentile and blocker features, an equity-times-pot residual head, and one model conditioned on `log(SPR)`. Same shards, same loss.
   Gate: at least 1.3x lower `val_wMAE` than step 1, or stay with the flat MLP.
3. **Flop accuracy and speed with a real model ($0).**
   Export (`export_turn_onnx.py --quantize-int8 --validate-shard ...`), pack as `RLM2`, run `golden_flop` best-response exploitability on 50-100 flops with `leafRefreshTolerance` in {0, 0.02, 0.05, 0.1}. Record oracle calls, solve seconds and exploitability per tolerance.
   Gate: pick the largest tolerance whose exploitability is within 0.1% pot of tolerance 0, then decide the Fast-tier iteration cap from measured seconds. Decide `tract` versus `ort` here, with numbers.
4. **Size the datagen from measurements ($0).**
   Time `golden_v2` on the 5700X (`--spots 200`), and with `--target-expl 0.7` to see mean iterations. Add the on-policy range round (flop-solved turn ranges, 20-30% of data) once step 3 gives a model that can solve flops. Choose the bet tree from the flop latency budget in step 3, not the other way round.
   Gate: a written cost per spot and the exact number of spots $30-40 buys.
5. **Cloud datagen ($30-40).**
   `tools/datagen-cloud.sh` on disjoint seed ranges; copy shards off as they appear; stop at the spot count step 4 allows. Train new specialists only if step 2 showed one model cannot cover SPR.
6. **Independent product work (can run any time, no cloud):** exact push/fold and ICM, full-hand range narrowing wired into Solver, Play, Record and Review, preflop anchors with a named reference for "accuracy".

## 4. Open decisions for the owner

1. Runtime: stay on `tract`, or approve `ort` (new dependency, DLL handling) after step 3.
2. What `.rlm` encryption is for (integrity only, or licensing).
3. ~~Whether a raked oracle is wanted.~~ Decided yes: implemented (see the update note at the top).
4. The success metric for "95% GTO" (suggested: exploitability as % of pot in-abstraction on a fixed suite of flops, reported by `golden_flop`).

## 5. Rules for the shared state

- Models are accepted only with a manifest. `uncharacterized` models are for development.
- The UI may show "Estimated" only when the flop response has `trust = estimated`; `out_of_distribution` must trigger an exact solve.
- A new datagen abstraction needs: a name in `ABSTRACTION_NAMES`, the same tree in `golden_flop`, and a model manifest naming it.

## 6. Results log

**2026-12-12, step 1-2 on Colab A100, existing 105,198 `golden_v1` shards, 1,000-spot 400-iteration validation, 60 epochs each [owner run]:**

| Model | Params | val wMAE | worst 10% | R-squared | realistic | node-lock | recursive | SPR <1 | SPR 6+ |
|---|---|---|---|---|---|---|---|---|---|
| Previous flat 1536x6 (legacy projection) | 36.6M | 3.570% | 10.44% | 0.9687 | n/a | n/a | n/a | n/a | n/a |
| A: flat 1536x6, valid-opp projection | 36.6M | 3.378% | 10.51% | 0.9742 | 1.577% | 2.328% | 7.081% | 2.914% | 4.201% |
| B: DeepSets w128, 2 rounds | 0.32M | **1.798%** | **4.43%** | **0.9982** | **1.070%** | **1.437%** | **3.251%** | **1.523%** | **2.250%** |

- B is 1.88x lower than A overall and 2.4x lower on the worst decile: the step-2 gate (1.3x) is passed. DeepSets is the architecture.
- Random recursive ranges are the hardest slice, realistic ranges the easiest; error grows with SPR. (An earlier 100-spot smoke test on a different checkpoint suggested the opposite ordering; this full validation supersedes it.)
- A's gain over the previous run may partly come from training length, not only the projection fix.
- Next: distil B into the fast flat student (notebook cell 6) and measure how much of the gain it keeps.

**2026-12-12, distillation (cell 6, 60 epochs, 3 synthetic rows per real row) [owner run]:**

| Model | val wMAE | worst 10% |
|---|---|---|
| A: flat teacher-free baseline | 3.378% | 10.51% |
| C: flat student distilled from B | **2.570%** (FP32 ONNX 2.590% on 500 spots) | 6.16% |
| B: DeepSets teacher | 1.798% | 4.43% |

- The student keeps about half of the teacher's gain (24% lower error than the flat baseline) at flat-model speed.
- **Dynamic INT8 broke it:** 9.765% against 2.590% FP32 (+7.2% pot). A plausible cause: the input layer mixes normalized reaches (typical 0.002) with scalars up to about 2-5, so a per-tensor 8-bit scale rounds the reaches to zero. The export now builds three INT8 variants (default, per-channel, per-channel with the input and output layers kept FP32), scores each against FP32 on the held-out shard, keeps the best and warns when none is within 0.1% pot. (Finding: ONNX Runtime renames Gemm nodes to `<name>_MatMul` before quantizing, so exclusion lists must use that name.) The earlier INT8 model in `models/` may have suffered from the same problem; not re-measured.

**2026-12-12, INT8 fix confirmed on the real student [owner run, 500 held-out spots]:**

| Variant | val wMAE | vs FP32 |
|---|---|---|
| FP32 | 2.590% | n/a |
| int8 default | 9.765% | +7.175% |
| int8 per-channel | 9.807% | +7.217% |
| **int8 keep_edges** (input and output layers FP32) | **2.734%** | **+0.144%** |

- The cause was the input layer: quantizing it rounds the tiny reach values to zero. Keeping the input and output layers in FP32 removes the damage.
- Shipping choice: `keep_edges` INT8. Cost: 0.144% pot (about 5% of the error); inference about 7.7 ms per 49-row batch against 13.5 ms FP32 and 4.9 ms for fully quantized (random-weight timing on the audit laptop, 8 threads).
- The warning threshold is now 0.25% pot. `tools/quantize_turn_onnx.py` does the INT8 step from a saved FP32 file one variant at a time (13 s and 0.9 GB peak on a 140 MB model), for runtimes with little RAM.
