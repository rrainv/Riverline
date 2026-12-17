# Riverline Solver — Master Plan V2 (Post-Audit & DeepSets Breakthrough)

> **Status:** Active master plan on branch `feat/solver-audit-fixes` (2026-12-17). Supersedes earlier flat-MLP / 3-SPR-specialist plans.
> **Principle:** Offline-first, free for users (`$0/mo` server cost), honest capability & `trust` badges (`Exact`, `Verified`, `Estimated`, `Unavailable`), zero silent hallucinations.

---

## 1. Where We Stand Today (Verified Facts)

- **DeepSets Teacher (`B`, `0.32M` params) on `105k` `golden_v1` spots:** **`1.798% pot wMAE`** (`R² = 0.9982`, **`1.070%` on realistic ranges**, worst 10% `4.43%`) vs `3.570%` old flat MLP / `3.378%` corrected flat MLP. Worth **~8× more training data** for `$0`.
- **Distilled Flat Student (`C`, `36.6M` params, `3×` synthetic rows):** **`2.570%` FP32** / **`2.734%` INT8 (`keep_edges`)** after keeping input/output layers in FP32 so small reaches (`~0.002`) don't quantize to zero.
- **Measured Inference Latency (Batch 49, laptop 8 threads):**
  - `tract-onnx` (current): `112 ms` FP32 · `3,979 ms` INT8 (unusable for live Flop).
  - `ort` (ONNX Runtime): `13.5–15.7 ms` FP32 · **`7.7 ms` INT8 (`keep_edges`)** (~14× faster FP32, ~500× faster INT8).
- **Optimizations Now Implemented in Code (`feat/solver-audit-fixes`):**
  - `flop.rs`:
    - Single oracle call serves both players (`2×`).
    - **Exact suit-isomorphic turn card collapse** (`49 → 36` on two-tone/paired-rainbow flops, `49 → 23` on monotone flops, `49` on suit-asymmetric priors — **0.000% accuracy loss**, verified by unit tests).
    - **Precomputed all-in showdown rank buckets** in `FlopNeuralSolverCore::new` (eliminates ~53k 7-card evaluations + 49 sorts per all-in leaf per iteration).
    - Per-leaf reach-tolerance cache (`set_leaf_refresh_tolerance`), cooperative cancel, non-finite check, OOD/out-of-box counters, rake safety gate.
  - `datagen.rs` & `tools/datagen-cloud.sh`:
    - `-C target-cpu=native` (AVX-512 / NEON), resumable 5,000-spot ordered shards, crash-safe checkpointing, adaptive stopping (`--target-expl 0.7`), `--rake cash`, `golden_v2` (`33/75/125% + all-in`), `--spr-min 0.3 --spr-max 25 --pot-max 120`, run manifest.
  - `src-tauri`:
    - IPC request validation, byte-fingerprint cache keys, per-solve cancel flags, panic safety (no abort-on-panic), authenticated `RLM2` container, `trust` field (`estimated` / `out_of_distribution` / `uncharacterized`).
  - `train_turn_mlp.py`:
    - Exact valid-opponent zero-sum projection + bounded rake head (`1 - expected_rake`), `--arch deepsets`, saved OOD stats, plus `distill_turn_student.py`, `validate_turn_model.py`, `int8_quantize.py`.

---

## 2. Strategic Decisions Locked

1. **Metric that matters:** **Decision quality** (top-action agreement + average EV lost on a miss vs exact `golden_flop` solves), targeting **median Flop exploitability ≤ 1.0% pot, worst ≤ 3.0% pot, average EV loss on misses < 0.3% pot** — sufficient to teach sound play and beat strong winning regs long-term.
2. **One unified rake-aware model** conditioned on `log(SPR)` + `(rake_pct, rake_cap)` (no 3-way SPR split).
3. **Desktop inference runtime:** Move to **`ort` + `keep_edges` INT8** (pending final owner sign-off on `onnxruntime.dll` bundling) + **heavily distilled leaner student** (`768×4` or `1024×4`, `15–20×` synthetic GPU rows from DeepSets teacher `B`, targeting `~2–3 ms` per batch!).
4. **Spend to compress months → days:** One-time **`~$40–$90` AWS Spot burst** (`2–4× c7g.16xlarge` 64-core Graviton @ `~$0.55/hr` each for 36–48h) + free **GCP `$300` / Azure Student `$100`** credits if desired + **~585 already-banked Colab CUs (`$0`)** for all GPU training & distillation.
5. **Cut ruthlessly (do NOT build for v1):**
   - Arbitrary live 3-way/4-way Flop/Turn DCFR solver (non-unique Nash, 64–128 GB RAM).
   - Postflop ICM & PKO Bounties.
   - Chasing GTO Wizard's `0.12%` Nash distance or a 10M-spot cloud library.
   - Unbreakable local weight DRM (keep `RLM2` AES-256-GCM for integrity + bar-raising).

---

## 3. Execution Waves (Days-to-Weeks Roadmap)

### Wave 1 — Days 1–4 (`$0` cash, ~5 Colab CUs)
1. **Run the Real Flop Benchmark on Colab** (`tools/solve_flop_with_mlp.py` + `golden_flop` exact best-response + decision-quality harness):
   - Measure actual Flop exploitability, top-action agreement, and EV-loss-on-miss for teacher `B` and student `C`, AND sweep leaf-cache reach tolerance `tol ∈ {0, 0.005, 0.01, 0.02}` to pick the safe desktop default.
2. **Test Heavy Distillation + Leaner Student (`$0` cash, ~10 CUs):**
   - Distill `15–20×` synthetic GPU rows from teacher `B` into `768×4` and `1024×4` students to measure whether we close the `2.57% → ~2.0%` gap while cutting latency `2–3×`.
3. **Merge `feat/solver-audit-fixes` → `main` & wire `ort` + UI `trust` badge.**
4. **Ship Exact Rust Push/Fold + ICM (`≤ 20bb`, 2–9 players, `< 300ms`)** — 99.9% exact, zero cloud compute.

### Wave 2 — Days 5–8 (`~$40–$90` one-time AWS Spot + ~80–120 Colab CUs)
5. **Lock `golden_v2` schema & generate `500k–1.0M` spots** in 36–48 hours on `2–4×` AWS Spot `c7g.16xlarge` using `tools/datagen-cloud.sh` (disjoint `--seed-offset` per box, auto-sync shards to Google Drive / S3) + fresh `2,000`-spot validation set (`--iters 400 --target-expl 0`, seed `9,000,000`).
6. **Train `golden_v2` DeepSets Teacher `B2` + Heavily Distilled Student `C2`** on Colab A100 → `keep_edges` INT8 export → pack `RLM2` with full provenance manifest → re-run Real Flop Benchmark.

### Wave 3 — Days 9–14 (`$0` compute)
7. **Unified "Walk Hand by Hand" Subgame Engine:** Route `Solver`, `Play vs Solver`, `Heads-Up Duel`, `Record a Hand → Check GTO`, and `Review` through one Rust `SolverOracle` with exact 1,326-combo Bayesian range narrowing street-by-street + 1-click Exact Deep Solve backup (`River <0.5s`, `Turn 2–8s`, `Low-SPR Flop 8–25s`).
8. **Dense Preflop Anchor Pack:** `HU (5–300bb)`, `6-max Cash (20–300bb, 2 rake tiers)`, `9-max Cash (20–200bb)`, `MTT (5–100bb w/ antes)` calibrated against our own Flop solver EVs + sizing translation for off-grid raises.

---

## 4. Major Upgrade for Multiway & Weak-Point Heuristics

Where exact HU DCFR / Push-Fold / Preflop Anchors do not reach — primarily **3-way / 4-way Flop & Turn** and **exotic off-grid preflop sizings** — we replace naive static rules with a **3-Layer Game-Theoretic Approximation Engine** (clearly badged `Estimated (Multiway)` or `Verified (Translated)`):

### Layer A — Exact 3-Way River CFR in Rust (Fast & Feasible)
- On the **River** (1 street, zero runout branching), a 3-way subgame with lean sizings (`50% / 100% / All-in`, cap 1) solves cleanly in Rust in **`< 1–2s`**. That eliminates heuristics completely on 3-way rivers!

### Layer B — 1-Step Multiway Best-Response EV Engine (Flop & Turn, Zero-Hallucination)
Instead of hand-coded "if top pair bet 60%" rules, compute **actual combo-level EVs** in Rust using our fast native 7-card evaluator (`eval.rs`):
1. **Exact / Fast Multiway Equity (`E_mw`):** Compute each hero combo's true equity against the joint `(R_1, R_2, ..., R_k)` villain ranges with **exact card-removal blockers** (e.g., holding `A♠` on a two-spade board blocks *every* villain's nut flush draws simultaneously).
2. **Multiway Defense Burden (`MDF_k`):** Split Minimum Defense Frequency across `k - 1` opponents behind:
   $$\text{MDF}_{\text{total}}(s) = \frac{P}{P + s}, \qquad \text{Defend}_{\text{per-opp}}(s) = 1 - \left(1 - \text{MDF}_{\text{total}}(s)\right)^{\frac{1}{k-1}}$$
   Each opponent defends only their top $\text{Defend}_{\text{per-opp}}(s)$ equity-ranked combos (tightening naturally as `k` grows!).
3. **Blocker-Aware Fold Equity & Positional Realization (`EQR`):**
   - Compute exact probability that **all** `k - 1` villains fold (`FE_all`) vs exactly one calls (`P_call1`) vs multiway call (`P_call2+`), weighted by hero's blockers.
   - Apply positional EQR multiplier (IP `~1.05–1.15`, sandwiched OOP `~0.78–0.88`, SB/BB `~0.85–0.92`) and **Nut Advantage** (who holds the top 5% combos on this texture) to select sizing (`Check`, `33%`, `75%`).
   - Output `EV(Check)` vs `EV(Bet s)` + softmax mixed strategy over near-tied actions + plain-English Teacher explanation (*"3-way OOP: each villain only needs to defend ~42% vs a 66% bet, so marginal top-pair checks to protect against two ranges"*).
- **Why this is a massive upgrade:** It uses real blocker math, real multiway equity, and real multiway MDF math — never recommends suicidal multiway bluffs, automatically respects nut advantage & sandwich position, and runs in **`< 50ms`** in Rust!

### Layer C — Future Wave 4 Extensions (Ranked by ROI)
1. **On-Policy Flop→Turn Range Round (`$0–$20`, ~10 CUs):** Harvest real Flop-reached Turn ranges from our v1 solver and mix 25% into `golden_v2` retraining.
2. **Batch Hand-History Import & Auto-Leak Coach (`$0`):** Paste 100–500 hands → instant local street-by-street GTO grading + personalized Leak Map & Drill Playlist.
3. **Top-50 Pre-Solved 3-Way Flop Anchor Pack (~20 MB static lookup):** Covers the most frequent 3-way textures (`BTN+SB+BB`, `CO+BTN+BB`) with true 3-way equilibrium benchmarks.
4. **Preflop–Postflop EQR Calibration:** Tune `preflop_eqr_solve.py` realization weights directly from our Flop solver's measured EVs.
