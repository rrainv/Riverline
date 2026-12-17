# Riverline Solver — Ruthless Second-Opinion Critique Handoff (V2)

> **Instructions for the Reviewer:** You are auditing **Master Plan V2** (`docs/SOLVER_MASTER_PLAN_V2.md`) and the latest code on branch `feat/solver-audit-fixes` **before** we merge to `main`, approve `ort`, or spend `~$40–$90` on AWS Spot CPU datagen.
>
> **Be ruthless, unbiased, and evidence-based.** Tag claims as `[code]`, `[model]`, `[measured]`, `[judgement]`, or `[unverified]`. Actively try to break our assumptions, find bugs in our newly added optimizations, and tell us if any part of V2 is over-engineered, mathematically flawed, or likely to fail in practice.

---

## 1. Context & Verified Baseline Facts

- **Repo:** `C:\Users\sjzns\Projects\riverline`, branch `feat/solver-audit-fixes`.
- **Previous audit:** `docs/SOLVER_SECOND_OPINION_AUDIT.md`, `docs/SOLVER_AUDIT_ADDENDUM_WEAKNESSES.md`, `docs/SOLVER_SESSION_HANDOFF.md`.
- **Key breakthrough since V1:**
  - On the existing `105,198` `golden_v1` shards (Colab A100, 60 epochs):
    - Corrected flat `1536×6` (`36.6M` params): `3.378% pot wMAE` (`1.577%` realistic, `R² = 0.9742`).
    - **DeepSets teacher `B` (`0.32M` params):** **`1.798% pot wMAE`** (`1.070%` realistic, `4.43%` worst 10%, `R² = 0.9982`).
    - **Distilled flat student `C` (`36.6M` params, `3×` synthetic rows):** `2.570%` FP32 / **`2.734%` INT8 (`keep_edges`)**.
  - Runtime benchmark (batch 49, laptop 8 threads): `tract` `112 ms` FP32 / `3,979 ms` INT8 vs **`ort` `13.5–15.7 ms` FP32 / `7.7 ms` INT8 (`keep_edges`)**.
- **Owner constraints:**
  - Free offline desktop app (`$0/mo` server cost), encrypted weights (`RLM2`), honest `trust` badges.
  - Willing to spend **`~$40–$90` one-time** on AWS Spot (`c7g.16xlarge` / `c7a.16xlarge`) to compress `golden_v2` datagen from months to 2–3 days, plus **~585 banked Colab CUs** (`$0`) for GPU training & distillation.

---

## 2. New Code Optimizations Just Applied (Audit These!)

1. **Exact Suit-Isomorphic Turn Card Collapse (`crates/riverline-solver/src/flop.rs`):**
   - `flop_symmetry_group` finds all $\pi \in S_4$ fixing the flop board set AND preserving exact `oop_prior`/`ip_prior` equality.
   - Partitions the 49 turn cards into orbits (`49 → 36` on two-tone/paired-rainbow flops, `49 → 23` on monotone flops, `49` on suit-asymmetric priors).
   - Evaluates only `unique_turn_indices` in `refresh_leaf` and maps each turn card's live combos into its orbit representative's canonical frame via `rep_canon_perm ∘ to_rep`.
   - **Audit question:** Is there *any* edge case (e.g., tie-breaking in DCFR, asymmetric node-locking added later, or non-equivariant flat student MLP) where orbit collapse could introduce silent error or break symmetry?
2. **Precomputed All-In Showdown Buckets (`crates/riverline-solver/src/flop.rs`):**
   - Precomputes sorted 7-card showdown entries & tie-bucket boundaries once in `FlopNeuralSolverCore::new` instead of re-evaluating & sorting inside `eval_all_in_leaf` on every iteration.
   - **Audit question:** `eval_all_in_leaf` still uses **1 deterministic river card per turn** (49 runouts total) rather than all 48 rivers (`49 × 48 / 2 = 1,176` runouts). How much variance/bias does a single deterministic river card per turn inject into all-in flop leaves on short-SPR spots, and should we replace it with exact all-in equity precomputed over all `1,176` turn×river pairs?

---

## 3. Specific Critique Questions on Master Plan V2

Please attack these 7 areas ruthlessly:

1. **Heavy Distillation Hypothesis (`15–20×` synthetic rows into `768×4` / `1024×4` student):**
   - Student `C` (`36.6M`, `3×` synthetic) dropped from `1.80%` (teacher `B`) to `2.57%` (`+0.77%` gap).
   - Is that gap mostly **data-bound** (so `15–20×` synthetic rows will close it to `~2.0%` even in a smaller `768×4` student), OR is it **architecture-bound** (flat MLP simply cannot represent card/blocker structure as tightly as DeepSets regardless of synthetic row count)?
   - Also: what about shipping a **hybrid/compact DeepSets student** (e.g. width `64`, 1 interaction round, INT8) instead of a flat MLP — could that beat `768×4` on *both* accuracy and latency?
2. **AWS Spot `c7g.16xlarge` (ARM Graviton) vs `c7a.16xlarge` (AMD EPYC) for `golden_v2`:**
   - We estimated `~$35–$55` for `500k` `golden_v2` spots and `~$75–$100` for `1.0M` spots on `c7g.16xlarge`.
   - Check our math: `golden_v2` has 3 bet sizes (`33/75/125% + all-in`). What is the real cost multiplier vs `golden_v1`, and is Graviton3/4 (`c7g`/`c8g`) actually cheaper per spot than AMD Zen4 (`c7a`) for branchy `f64` DCFR loops?
3. **`f32` DCFR & Board-Setup Amortization in `datagen.rs`:**
   - Should we implement `f32` inner loops and/or `--variants-per-board` amortization in `datagen.rs` *before* spending `$40–$90` on AWS Spot, or is the engineering/correctness risk higher than the dollar savings?
4. **3-Layer Multiway Heuristic Design (Section 4 of `SOLVER_MASTER_PLAN_V2.md`):**
   - Critique Layer A (Exact 3-Way River CFR) and Layer B (1-step multiway best-response using exact blocker equity + split MDF `1 - (1 - MDF)^(1/(k-1))` + positional EQR).
   - Specifically: where does the split-MDF formula break down in real 3-way poker (e.g., overcalling, squeezed middle player, protection vs thin value, raising/check-raising)? How misleading can Layer B be, and what concrete guardrails or simplifications make it genuinely trustworthy?
5. **Exact Rust Push/Fold + ICM (`≤ 20bb`, 2–9 players):**
   - Is exact 9-player ICM Push/Fold really `< 300ms` in Rust without abstraction, or does 9-player Malmuth-Harville ICM computation ($9!$ or $O(N \cdot 2^N)$ subset DP) blow up inside an inner Fictitious Play / CFR loop? What exact algorithm & caching makes 9-player ICM genuinely sub-second?
6. **Preflop–Postflop Seam & Off-Grid Sizing Translation:**
   - Calibrating `preflop_eqr_solve.py` against our Flop solver sounds clean, but preflop has multiway pots (3-way squeezes, limps, cold calls). How big is the real-world error of an EQR-based 6-max/9-max preflop anchor pack vs commercial preflop solves?
7. **Sequencing & Trap Check:**
   - Is there **any** remaining blocker in our code or plan that could invalidate our `golden_v2` shards once generated on AWS Spot, or block shipping Wave 1 (`ort` + real Flop benchmark + Push/Fold) cleanly?
