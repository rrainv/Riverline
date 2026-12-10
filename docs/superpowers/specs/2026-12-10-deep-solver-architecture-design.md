# Riverline Pro Solver & Cloud Training Architecture — Final Master Design Spec

**Date:** 2026-12-10
**Status:** Finalized Master Spec (Ready for Independent Adversarial Review & P1 Kickoff)
**Budget Target:** **~\$38–\$42 Cloud** (or **\$0** via Technion Darwin/Lambda HPC + Azure Student Credits) + **Free Local Fleet** (Desktop Ryzen 5 + GTX 1660 Super 32 GB + Zenbook 14 OLED Ultra 9 185H 22 threads + Intel Arc 32 GB = **34 free CPU threads**).

---

## 1. Architecture Rigidity & Multi-Year Contract Lock (Never Rebuild Twice)

Every layer sits behind an immutable, versioned contract so future models, anchors, and UI upgrades drop in cleanly for years without ever throwing away earlier work:

1. **Single Source of Truth in Rust (`crates/riverline-solver/`):**
   - Owns ALL postflop solving (River HU/3W/4W, Turn HU, Flop HU/3W/4W, Best-Response, Tree Inspection, and Atomic Shard Data Factory), compiling to **native x86_64 (`rayon`)** for the Tauri 2.0 PC executable + cloud data gen, AND **`wasm32-unknown-unknown`** for web preview/tests.
   - TS `engine/` stays focused on fast synchronous UI math (cards, replay, exact equity, Malmuth-Harville ICM, shorthand).
2. **Strict Rust Trait Boundaries:**
   - `trait LeafValueModel` — abstracts neural evaluation (`ONNX opset 17` or exact fallback). Upgrading a model years from now is a **1-file binary swap** with zero changes to DCFR trees, node-locking, Tauri IPC, or UI.
   - `trait TreeSolver` — uniform River / Turn / Flop / 3-Way / 4-Way DCFR interface with custom bet menus, dead cards, rake, asymmetric ICM `(oop_bf, ip_bf)`, and live bucket/combo node-locks.
   - `trait PreflopAnchorStore` — uniform multi-axis anchor lookup + exact mathematical interpolator.
3. **Versioned Self-Describing Storage (`%LOCALAPPDATA%/Riverline/`):**
   - **`RCFV v2` / ONNX `opset 17` + JSON Manifest:** `abi_version`, `feature_schema_id`, `sha256`, per-slice held-out MAE (`overall`, `monotone`, `paired`, `ultradeep`, `3bp`). Exported FP32/FP16 (no Turing-incompatible BF16!) so ONE binary runs on both Desktop (CUDA/DirectML) and Zenbook (DirectML/OpenVINO/CPU).
   - **`RANC v1` (Preflop Anchor Packs)** + **SQLite/LMDB Local Cache** (caches solved canonical Flops for `< 1 ms` instant reload + stores imported hand histories). Keeps `public/assets/` and git tiny.
4. **Pure GTO Brains + Live Native Exploits:**
   - Neural models stay **100% pure GTO** (zero opponent-bias dilution).
   - Live custom node-locks (`Realistic Rec`, `Nit`, `Maniac`, custom bucket locks, "Test My Strategy") are solved dynamically on the active 1–2 streets across native CPU cores; exploit explanation lives in the Teacher layer.
5. **Dedicated `ml/` Workspace:**
   - `ml/train/`, `ml/eval/`, `ml/cloud_run.sh`, `ml/pyproject.toml` separated cleanly from `tools/` UI audits, enabling 1-command deployment on Vast.ai, RunPod, or Technion Darwin/Lambda.
6. **Automated Trust & Regression Gate (`benchmark:solver`):**
   - Enforces zero-sum/rake conservation (`< 1e-6`), strict game-theory monotonicity, per-slice held-out MAE ceilings (overall, monotone, paired, ultradeep, 3BP), and 2-street exploitability verification on **50 frozen golden Flop fixtures**.

---

## 2. Full Street-by-Street & Multi-Format Architecture

### 2.1 Exact Multi-Player Asymmetric Push/Fold & Reshove Atlas (`1..15 bb` + `18–25 bb`, **\$0 Local**)
- Exact `169 × 169` DCFR (`< 0.0001 bb` exploitability) run locally on Zenbook (~40 min).
- Covers every integer depth `1..15 bb` + `18/20/25 bb` reshove, exact `players_behind ∈ [1..8]` wake-up probability, first-order **card bunching** adjustment, and asymmetric ICM pairs `(hero_bf, caller_bf)`: `(1.0, 1.0)`, `(1.5, 1.5)`, `(2.2, 2.2)`, `(1.8, 1.1)`, `(2.5, 1.1)`, `(1.1, 1.8)`, `(1.1, 2.5)`.
- Formats: Cash (0%/5% rake), Ante Cash, Live Straddle (`2x`), MTT BB-Ante. Bridges into `FlopCFVNet` at `12–20 bb`. *(PKO/Bounty excluded so `BF ∈ [1.0, 3.0]` stays pure.)*

### 2.2 Postflop-Backed Multi-Seat Preflop (Anchors + Live Custom Solving, **\$0 Local**)
- **Lean, High-ROI Anchor Axes:**
  - `players_behind`: **All 8 seats `0..7`** (SB through 9-max UTG — **\$0** locally, zero seat interpolation error!).
  - Stack Depth: **7 log-spaced anchors** (`6, 12, 20, 40, 100, 200, 400 bb` ultradeep).
  - Open Sizing: **2 anchors** (`2.2x` MTT/Online, `3.0x` Live/Deep) + exact pot-odds/MDF shifts for `2.0x / 2.5x / 4.0x`.
  - Rake: **3 anchors** (`0%`, `5%/2.5bb`, `10%/5.0bb`) with strict **"No Flop, No Drop"** (`0%` rake on preflop folds, full capped rake on Flop leaves).
  - Formats: Standard Cash, **Ante Cash** (`0.25 bb/p` & `1 bb` BB-Ante), **Live Straddle** (`2x` UTG/BTN), **Limp-Heavy Home Games** (`Open-Limp`, `Over-Limp`, `Limp-Iso`, `Limp-3Bet`), **MTT BB-Ante + Asymmetric ICM**, and **3-Way Squeeze / Cold-4-Bet**.
- **Live Custom Preflop Solving (`< 200 ms`):** Thanks to bringing back compact **`FlopCFVNet`** (~\$4), non-anchor custom preflop spots (e.g., `3.5x` open at `250 bb` with straddle) can also be solved live on demand!

### 2.3 Flop -> Turn -> River Postflop Pipeline (HU, 3-Way, 4-Way & 5+ Way)

| Street / Format | Engine (Native Multi-Core Rust) | Leaf Evaluator | Target Speed (PC) | Target Accuracy |
|---|---|---|---|---|
| **River HU (5 cards)** | 100% Exact Rust DCFR (`f64`) | Exact Showdown / Fold | **`< 8 ms`** | **`< 0.1%` pot expl** |
| **River 3-Way & 4-Way** | 100% Exact Rust Multiway DCFR (**\$0 cloud**) | Exact Multiway Showdown | **`< 40–90 ms`** | **`< 0.4%` pot expl** |
| **Turn HU (4 cards)** | 100% Exact Rust Isomorphic 48-River DCFR | Exact 48-River Subtrees | **`< 35 ms`** | **`< 0.3%` pot expl** |
| **Flop HU Fast (3 cards)** | Exact 1,326-Combo Rust Flop DCFR | **Full 1,326-Combo Cross-Attention `TurnCFVNet`** | **`50–120 ms`** | **`0.20%–0.35%` pot MAE** |
| **Flop HU "Deep Verify"** | Exact 2-Street Rust DCFR (`Flop -> Top 12 Iso Turns`) | `TurnCFVNet` at depth-2 (**\$0 extra training**) | **`~0.8 s`** | **`~0.10%–0.20%` pot MAE** |
| **Flop/Turn 3-Way** | Exact 3-Player Rust MCCFR/DCFR | **`Turn3WayCFVNet`** (256-bucket + blockers, 1.5M spots) | **`120–300 ms`** | **`~0.7%–0.9%` pot MAE** (CCE) |
| **Flop/Turn 4-Way** | Exact 4-Player Rust MCCFR/DCFR | **`Turn4WayCFVNet`** (64-bucket, 250k spots) | **`180–400 ms`** | **`~1.5%–2.0%` pot MAE** (CCE) |
| **Flop/Turn 5+ Way** | Exact Multiway Equity + **Position-Aware Field Folding** | Merge extra villains (middle-trap vs closing-action) onto **4-Way/3-Way Specialist** + shared-MDF | **`200–450 ms`** | Honest `Estimated · Multiway reduction` |

---

## 3. Neural Brain Specifications & Zero-Loss Optimizations

### 3.1 Core Models (Only 4 Compact ONNX Brains Total)
1. **`TurnCFVNet` (HU Flagship — 3-Seed Ensemble, ~15–20 MB FP16/INT8 each):**
   - **Suit-Canonicalized Full 1,326-Combo Representation** (24× symmetry reduction, **zero bucketing error, exact suit blockers**).
   - **Rank × Suit Cross-Attention + Residual Backbone** (~10M–15M params).
   - **Residual ICM Delta Head:** `cfv = cfv_chipev + icm_head(x, oop_bf, ip_bf)` forced to **exact `0`** at `BF = 1.0` (80% Chip-EV / 20% ICM data split — zero Chip-EV dilution!).
   - **Auxiliary Policy Head:** Predicts root action mix for free from the same DCFR data -> **`< 2 ms` live preview + 3× faster DCFR warm-start**!
   - **OOD Guard:** Whenever the 3-seed ensemble disagrees by `> 1.5%` pot on an unusual custom range, auto-triggers **Deep Verify** or falls back to exact stratified Turn->River Rust DCFR.
2. **`FlopCFVNet` (HU Preflop Leaf, ~\$4):** Compact net trained on 500k Flop->Turn solves via `TurnCFVNet` for instant `< 200 ms` live custom Preflop solving.
3. **`Turn3WayCFVNet` (3-Way Specialist, 2-Seed):** 256 potential-aware buckets + blocker channels, trained on **1.5M** 3-way Turn spots.
4. **`Turn4WayCFVNet` (4-Way Specialist):** 64 potential-aware buckets, trained on **250k** 4-way Turn spots.

### 3.2 Smart Training & Zero-Loss Optimizations
- **Flop-Filtered Realistic + 15–20% Safety-Padded Ranges:** Sample realistic preflop ranges (SRP, 3BP, 4BP, Limp-Iso, Straddle, BvB), widen by `+15–20%` for safety, pass through a 20-iter Flop DCFR filter, and prune dead trash combos (`weight < 1e-4`).
- **16 Stratified Rivers for Bulk Gen (`10M` spots), 48 Exact Isomorphic Rivers for Hard Mining (`2M` spots):** 3× faster data generation with `< 0.05%` pot difference, paired with **4 rounds of ReBeL hard-example mining** on monotone, paired, ultradeep (`SPR 6..35` with `150%/200%` overbets & `raise_cap = 1..2`), and narrow 3BP/4BP spots.
- **Isomorphic Turn Card Compression on Flop Solves:** ~30% faster Flop solving, 0% math loss.
- **Regret-Based Dead-Action Pruning (Pluribus/Libratus):** 2.5×–4× faster DCFR convergence, 0% equilibrium loss.
- **Warm-Start DCFR on Exploit Lab Edits:** ~50% fewer iterations.
- **SIMD `f32` Inner Turn/Flop Subtrees + Atomic Deterministic `10,000`-Spot Shards + `--threads` Thermal Cap** (e.g., `14` on Zenbook, `10` on Desktop).

---

## 4. Real Hand Histories & Unified `/training` Experience

- **Real Hand History Engine (extending `handHistoryParser.ts` + `batchImport.ts`):**
  1. **100% Offline Overnight Batch Leak Audit:** Native 22-core Rust audits thousands of imported PokerStars / GGPoker / 888 / Winamax / PokerNow hands for exact `bb/100` EV loss by street, position, and texture.
  2. **Real Pool MDA -> Exploit Lab:** Extracts your real pool's fold-to-cbet / fold-to-turn-barrel / bluff-catch rates as custom **Pool Archetypes**.
  3. **Real-Distribution Seeding & "Drill My Leaks":** Weights cloud data generation by real poker spot frequencies, and drops your top 10 EV-loss hands straight into the **Playable Solver Table**.
- **Unified `/training` Room:** Elevates **Playable Solver Table** (Continuous Flop->Turn->River + 5-Hand Rapid + "Drill My Leaks") as the flagship engine, keeping Quick Drill & 5-Spot Gauntlet as crisp 2-minute warmups.

---

## 5. Final ~\$40 Hybrid Budget Breakdown (Vast.ai / RunPod vs. \$0 Academic/Student)

| Workstream | Hardware | Est. Cost |
|---|---|---|
| **10M bulk (16-river) + 2M hard-mined (48-river) HU Turn spots** | Cloud 64–128 core CPU (~45 hrs @ \$0.30/hr) | ~\$14 |
| **1.5M 3-Way + 250k 4-Way Turn spots** | Cloud 64-core CPU + local 34-thread fleet | ~\$7 |
| **3-Seed Cross-Attention `TurnCFVNet` + Policy + ICM Head + 4-Round ReBeL** | Cloud RTX 4090 (~26 hrs @ \$0.38/hr) | ~\$10 |
| **Compact `FlopCFVNet` (500k Flop spots + 4h 4090)** | Cloud CPU + RTX 4090 | ~\$4 |
| **`Turn3WayCFVNet` + `Turn4WayCFVNet`** | Cloud RTX 4090 (~10 hrs @ \$0.38/hr) | ~\$4 |
| **Storage / Buffer** | Cloud | ~\$2 |
| **Push/Fold Atlas, All `0..7` Seat Preflop Anchors, Exact 3W/4W River, Verification** | Desktop + Zenbook (34 threads) | **\$0** |
| **Total Out-of-Pocket** | | **~\$41** *(or **\$0** via Technion Darwin/Lambda + Azure Student \$100 credit!)* |

---

## 6. Queued Implementation Milestones (Starts Only After Adversarial Review & Approval)
1. **P1 — Rust Single-Source Solver Core (`crates/riverline-solver`):** `LeafValueModel`/`TreeSolver` traits, native `rayon` Turn->River Isomorphic DCFR, Exact 3W/4W River, Dead-Action Pruning, Atomic Shard Data Factory.
2. **P2 — `ml/` Workspace & Local Smoke Test:** Smart Flop-Filtered Sampler, Exact Multi-Player Push/Fold Solver, Cross-Attention `TurnCFVNet` + Policy/ICM Heads in PyTorch CUDA, 10k local smoke test, `ml/cloud_run.sh`.
3. **P3 — Tauri 2.0 Native PC Executable + ONNX Runtime + Hand History Batch Audit + "Deep Verify"**.
4. **P4 — Hybrid Local + ~\$41 Cloud Training Run (or \$0 Technion/Student) + 50-Flop Calibration Gate + Full Integration**.
