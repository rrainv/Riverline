# Adversarial Review — Riverline Pro Solver Master Spec (2026-12-10)

**Reviewer stance:** independent, skeptical. Checked against the repo as of 2026-12-10 (`feat/v2-math-wasm-turn-cfv-table`) and against standard results from DeepStack, ReBeL, Pluribus, Libratus and CFR+/DCFR.
**Headline:** The engineering discipline is real. The spec's accuracy and latency numbers are not backed by anything the repo measures today, and the ~$41 compute budget is off by roughly **5–25×**. The core HU Turn→Flop accuracy question has not been tested yet, and the spec schedules Tauri, ONNX, four neural models, multiway, ICM and hand-history work before anyone finds out whether that core works.

---

## 0. Measured ground truth (do this before arguing with anything below)

I built `crates/riverline-solver` natively (`--release`, `target-cpu=native`, f64, single thread, 2.3 GHz Xeon vCPU) and ran `RiverSolverCore` with **realistic range sizes**. The harness is `crates/riverline-solver/examples/rbench.rs` (added alongside this review). Run it with `cargo run --release --example rbench -- <R> <raise_cap> <iters>`.

| Config (pot 20, stack 100, bets 33%/75% + all-in) | Decision nodes | ms / DCFR iteration | Exploitability |
|---|---|---|---|
| R=60, no raises (≈ your `generate-cfv-dataset` spots) | 12 | 0.035 | — |
| R=1081, no raises | 12 | 0.65 | — |
| **R=1081, raise cap 1** | 28 | **1.40** | 1.54% pot @100 it · 0.73% @200 · **0.36% @400** · 0.17% @800 |
| R=1081, raise cap 2 | 56 | 2.7–2.9 | — |

Caveats: hand scores are random rather than taken from a real board, and the hardware is a cloud vCPU. Expect a real Ryzen 7500 core to run ~1.5× faster. f32 + SIMD might give another ~2×. Treat these as numbers within a factor of ~2, not exact values. They are still far better grounding than anything in the spec. Rerun on real boards.

**Two facts follow immediately:**
1. Your 25k-spot dataset (93 s, ~3.7 ms/spot) used **4–10 hand classes per player (~20–80 combos) with `raiseCap: 0`**. Real postflop ranges are 15–20× more combos and need 2–4× more tree. Every throughput intuition built on that dataset is optimistic by roughly two orders of magnitude.
2. **100 DCFR iterations is not converged** for realistic ranges. That run shows ~1.5% pot exploitability at 100 iterations, and you need ~400 iterations to reach 0.35%. Labels generated at 100 iterations carry error **larger than the 0.20–0.35% pot MAE target the net is supposed to hit.** A network cannot learn below its label noise.

---

## 1. Top 3 things this design got right (earned)

1. **The verification culture is genuinely good.** Exact O(R) inclusion–exclusion terminals, an independent O(R²) best-response checker, bit-exact WASM↔TS parity, zero-sum enforcement in the leaf net (`zeroSumErr ~6e-9`), and a single `benchmark:solver` gate. Most hobby solvers never get here. Keep this, and point it at the right target (§2, flaw 1).
2. **Full-1,326-combo CFV output for HU instead of hand buckets.** This is the ReBeL approach and it is correct. Bucketing error was the main weakness in DeepStack-era nets, and keeping exact card removal is the right call. (The *architecture* chosen to do it is wrong; see flaw 2.)
3. **Pure-GTO nets with exploits solved live, the `LeafValueModel` trait with an exact fallback, FP32/FP16 export (no BF16 on Turing), and excluding PKO.** These are sound scoping and ops decisions that keep the learned component replaceable.

---

## 2. Top 5 flaws, ranked

### Flaw 1 — CRITICAL: Nothing measures flop accuracy against ground truth, and the current flop "depth-limited" solver isn't depth-limited solving

What the repo actually does (`engine/solver/flop-subgame.ts:246–371`):
- The neural leaf is evaluated **once, at construction, using the flop *root* priors** (`oopWeights: combos.oopPrior`). It is never re-queried with the ranges that actually reach each leaf. DeepStack and ReBeL leaves must be functions of **current** reaches at each (or every k-th) iteration. Otherwise the flop strategy is optimized against a frozen leaf that doesn't react to it, and the equilibrium is meaningless.
- The net was trained **only on 5-card river spots** (`generate-cfv-dataset.mjs` deals 5 board cards) and is fed a **3-card flop board** at runtime. That input is out of distribution by construction.
- The leaf is then **blended 65% showdown equity / 35% net**, which is a heuristic with no game-theoretic meaning.
- `benchmark:solver` check 14 (`flop_depth_limited_cfv`) passes if the EVs are finite and the run takes under 1.5 s. Check 4 (`turn_kq72_8rivers`) uses 3-class ranges and has **no exploitability threshold**. The flop "exploitability" the session reports is measured against its own leaf model, which is circular.

So the spec's `0.20–0.35% pot MAE` for Flop HU Fast and `0.10–0.20%` for Deep Verify have **no empirical anchor**. Today's best measured number is **3.06% pot MAE on toy river spots**, and the spec asks for a 10–15× improvement on a harder street.

**Fix:** Before any cloud money, build a **full-game reference**: 20–50 golden flops with deliberately small trees (one bet size + all-in, raise cap 1), solved *exactly* flop→turn→river natively overnight. Optionally cross-check them against an established open-source solver used purely as an offline oracle. If you do, check its license (TexasSolver and `postflop-solver` are AGPL), and don't link or ship it. The gate metric is the **full-game exploitability of the flop strategy produced with the net leaf** (best response computed with exact turn+river), compared against a **pure-equity-leaf baseline**. If the net doesn't beat that baseline by a wide margin, stop.

### Flaw 2 — CRITICAL: The 1,326-token cross-attention net is the wrong tool, and the latency targets are off by orders of magnitude

**Training cost, taken literally:** ~12M params applied per token over 1,326 tokens means 2·P·T ≈ **32 GFLOP forward** per sample. Six attention layers at d=256 add ~11 GFLOP, so a training step costs ~128 GFLOP/sample. 12M rows × 10 epochs ≈ **1.5×10¹⁹ FLOP**. An RTX 4090 at a realistic ~65 TFLOPS sustained (FP16 tensor ops with FP32 accumulate, ~40% MFU) gives **~65 GPU-hours per seed, ~200 h for 3 seeds**, against the spec's 26 h. Naive attention also needs ~28 MB per sample per layer for the 1326² score matrix, so FlashAttention/SDPA is mandatory.

**Inference cost, which is what actually kills it:** a flop solve with a turn-start CFV net queries the net for every (flop line reaching the turn × turn card) at every leaf refresh. Take ~8 lines × ~45 turn cards × 200 iterations ≈ 72k evaluations. At 43 GFLOP each that is **~3 PFLOP per flop solve**. On a GTX 1660 Super (TU116, no tensor cores, ~5 TFLOPS FP16 sustained) that is **~10 minutes**, against a target of **50–120 ms**. On the Zenbook iGPU or CPU it is worse.

**Fix:** Use a DeepStack/ReBeL-style **MLP**: input = 2×1,326 ranges + pot/stack/board encoding, output = 2×1,326 CFVs with an outer zero-sum layer, 4–6 layers × 512–1,024 wide (~3–8M params, ~6–16 MFLOP per eval). That is 3,000–5,000× cheaper per eval, it trains on the GTX 1660 Super, and it runs on CPU. Even then, a 50–120 ms flop solve needs leaf refreshes every k iterations (not every iteration), batched turn cards, and ~100–200 iterations. Plan on **0.3–1 s** and be pleasantly surprised.

**The exact-solver latency targets are also unrealistic (measured):**
- **River HU `< 8 ms` at `< 0.1%` pot:** R=1081 with raise cap 1 takes 1.4 ms/iteration single-threaded, and <0.1% needs ~1,000+ iterations, so ~1.5 s on one core. Multithreaded f32 SIMD might reach ~100–200 ms. Small trees with narrow ranges are fast, but realistic spots miss the target by 10–100×.
- **Turn HU exact 48-river `< 35 ms`:** ~8 lines × ~40 iso rivers × 1.4 ms ≈ **450 ms per iteration** single-threaded, so ~45 s for 100 iterations, ~4 s on 12 threads, using ~1 GB of f64 solver state. That is roughly **100× off**. It matches the seconds-scale turn solves that mature commercial solvers report. Isomorphism gives **zero** reduction on rainbow turns.

### Flaw 3 — CRITICAL: The data-generation math is off ~5–25×, and the cheap labels are biased

Per turn spot (R≈1,081, raise cap 1, ~6–8 turn lines that reach the river, f64, 1 vCPU):

| Mode | 100 it | 400 it (≈0.35% pot) |
|---|---|---|
| 16 stratified rivers | 13–18 s | 54–72 s |
| ~40 iso rivers ("48 exact") | 34–45 s | 134–179 s |

- 10M bulk at 16 rivers and 100 iterations ≈ **50k vCPU-h**. 2M hard at 40 rivers ≈ **25k vCPU-h**. Total ≈ **75k vCPU-h**.
- The spec budgets **45 h × 64–128 vCPU = 2.9k–5.8k vCPU-h**, which is 13–26× short. Even granting a generous 3× from f32 SIMD plus pruning, it is still ~**25k vCPU-h ≈ $100–175** at the cheapest public ~$0.004–0.007/vCPU-h rates. At the ~400 iterations needed for label quality, it is **$400–700**. Smaller pruned ranges (R≈600–800) knock off ~25%.
- Storage: 12M rows × (2×1,326 inputs + 2×1,326 outputs) in FP16 ≈ **128 GB**. Streaming that from NVMe is fine. Moving it from a CPU box to a GPU box, and paying cloud disk for it, is not free.
- Training: as specified, ~200 GPU-h ≈ $70–80, not $10. The MLP alternative costs ~$5–15 and can run on your own 1660 Super.

**Realistic total for the HU path alone: $150–800**, not $41. Data generation dominates, not GPU time. That makes the Technion Darwin/Lambda CPU allocation the single most valuable resource in the plan.

**Label bias from 16 stratified rivers:** `buildStratifiedRiverSubset` stratifies by **rank tier** (A–T / 9–6 / 5–2), not by suit. A flush-draw combo's CFV depends on how many of its suit's cards fall in the 16-card sample, so per-combo labels for draws carry **systematic** error. The spec's "< 0.05% pot difference" is presumably an aggregate or root-EV comparison. The net learns per-combo values, so measure **per-combo MAE on draw-heavy boards** before using 16-river labels at all. A cheaper unbiased option: sample rivers *randomly* per spot (not a fixed stratified set) and treat the result as noisy-but-unbiased targets. That is the ReBeL/DeepStack approach.

### Flaw 4 — MAJOR: The 3-Way/4-Way CFV nets are ill-posed, not just underfit

- With ≥3 players there is **no unique value** for a subgame. Different equilibria give different leaf values, and CFR converges to no particular one. A value net trained on 3W/4W CFR outputs learns **solver noise and initialization artifacts**. Pluribus deliberately avoided leaf values: at the depth limit each player chooses among *k* blueprint continuation strategies. The spec's "(CCE)" label shows awareness of this, but a CCE-target value function still isn't a well-defined regression target.
- `Turn4WayCFVNet` on 250k spots with 64 buckets combines an ill-posed target, a tiny dataset and coarse abstraction. Its 1.5–2.0% pot MAE claim cannot be verified, because there is no exact 4-way reference to measure MAE against.
- None of this exists in the repo today (the "3-way selector" in STATE.md is a Flop/Turn/River street picker). Building it means a full multiway tree builder, multiway showdown evaluation, multiway data generation, two nets and two calibration suites.

**Fix:** Cut both multiway nets. v1 gets exact 3-way **river** CFR (labeled "approximate equilibrium, CFR, multiway") plus honest equity/realization heuristics for 3W/4W flop/turn under the existing `Estimated · Multiway` label. Revisit Pluribus-style continuation strategies in v2 if users actually play multiway spots in the app.

### Flaw 5 — MAJOR: Postflop ICM via a constant `(oop_bf, ip_bf)` is wrong on two axes

1. **General-sum convergence.** With bf_oop ≠ bf_ip (or with any bf ≠ 1 applied asymmetrically to wins and losses), u_oop + u_ip ≠ const. In two-player general-sum games, CFR/DCFR has **no Nash convergence guarantee**: regret minimization drives the empirical joint play toward the coarse-correlated-equilibrium set, and the product of average strategies need not be Nash. It usually behaves fine on near-constant-sum games, but you must **measure** it. "Exploitability" isn't defined here. Report **NashConv** (the sum over both players of best-response gain vs. the current profile). This also applies to the existing push/fold tables that report "expl 0.000023 bb" under asymmetric ICM. Also, your benchmark's "zero-sum conservation < 1e-6" gate **cannot hold in ICM mode**. The spec contradicts itself here.
2. **The risk premium is not constant in bet size.** For a concave $EV(chips) curve and a symmetric ±x gamble, bf(x) ≈ 1 + |E''|·x / E' for small x. It starts at **1.0 for tiny bets and grows roughly linearly** with the fraction of stack at risk. A single bf calibrated at all-in overstates the risk premium on a 33% c-bet by a large factor. A `(oop_bf, ip_bf)` pair also can't encode which *other* stacks are at the table, and those determine the curve.

**Fix:** Drop bf-scaling for postflop. You already have exact Malmuth-Harville ICM (`engine/icm.ts`, verified to 1e-9). At each terminal, compute **$EV of the actual final stack vector** for each player. There are only a handful of distinct chip outcomes per line (win / lose / chop), so it is cheap and exactly captures the nonlinearity. Run ICM **only in the exact river/turn solvers** in v1. The neural `icm_head` should be deferred: a residual head conditioned on two scalars can't represent the dependence on the full stack/payout structure, and it would need its own ground-truth suite.

---

## 3. Direct answers to the handoff's six questions

**Q1. Is the $41 compute estimate realistic?** No. It is **5–25× low** depending on iteration count and range size (§2, flaw 3). The binding cost is CPU data generation (~25k–75k vCPU-h), not the 4090.

**Q2a. Can a 1,326-combo attention net train cleanly in 26 h?** As specified, ~200 GPU-h for 3 seeds, with FlashAttention mandatory. More importantly, it is undeployable on your target hardware at the stated flop latency. Use an MLP (§2, flaw 2). If you want structure, the cheap version is a 52-card or 13-rank×4-suit **factorized** encoder feeding an MLP head, not 1326² attention.

**Q2b. How does suit canonicalization actually work, and where are the tie-breaking traps?**
1. For each suit s, compute key(s) = (number of board cards in s, ranks in s sorted descending). Sort suits by key descending and relabel in that order.
2. **Ties** occur when suits have **identical keys**. That covers every *empty* suit (2-1-1 turn: one empty suit; 3-1: two; monotone: three), and also **paired boards whose pair cards sit in different suits with matching rank sets**, e.g. `As Ah 7c 2d` (♠ and ♥ both = {A}) or `As Ks Ah Kh`. The residual stabilizer G (up to |G| = 6 on a monotone turn) leaves the *board* unchanged but **not the ranges**.
3. Board-only canonicalization therefore requires the net to be **equivariant under G**. You have two options:
   - **(a)** Break ties using the ranges (e.g., lexicographic compare). This is deterministic, but a tiny range change can flip the assignment, so a non-equivariant net gives discontinuous outputs.
   - **(b) (recommended)** Augment training with random permutations within G, permuting inputs and labels together. At inference, **average over all |G| permutations** (un-permuting each output). That gives exact equivariance by construction and costs ≤6 MLP evaluations.
4. The combo remap must re-sort (c0, c1) after permuting suits. Precompute 24 permutation tables of length 1,326 and property-test `f(π·x) = π·f(x)` on exact solver outputs before trusting the net.
5. **Correction to the spec:** the "24× symmetry reduction" does **not** shrink the 1,326-vector. It shrinks the *distribution of boards* (≈16.4k strategically distinct turns vs. 270,725 raw). That is a sample-efficiency gain, not a model-size gain.

**Q3. Does ICM via `(oop_bf, ip_bf)` hold up, and is bf constant across bet sizes?** See §2, flaw 5. The game is general-sum and convergence must be verified with NashConv. bf is not constant: it rises from ~1 for small bets toward its all-in value. Use exact terminal ICM instead.

**Q4. Is `Turn4WayCFVNet` worth it?** No. It is a trap, and so is `Turn3WayCFVNet`. Both are ill-posed targets, not merely underfit ones (§2, flaw 4).

**Q5. What happens with flop-filtered training ranges and distorted node-lock reaches? Is the ensemble OOD guard reliable?**
- **Ensemble disagreement is not a reliable OOD detector.** Seeds trained on the same data share inductive biases and tend to be **confidently wrong together** under structured shift. Node-lock-distorted ranges are exactly that kind of shift. The 1.5% pot threshold also sits *below* today's per-combo error.
- **The worse problem is pruning.** The spec drops combos with weight < 1e-4, so labels for those combos are missing or garbage. A node-lock that puts weight on "trash" then queries outputs the net never learned. Re-solving gadgets also *need* opponent CFVs for **all** hands, including zero-reach ones. Prune only from the solver's work, never from the label set.
- **Fixes:**
  - Build the training-range mixture from ~50% realistic flop-filtered ranges, ~30% DeepStack-style **random recursive ranges** (deliberately broad), and ~20% ranges produced by **applying random node-locks during data generation**.
  - Use a range-space OOD score: distance from the leaf's (OOP, IP) range embedding to the training distribution, e.g. Mahalanobis on decile/texture features. Calibrate the score against the golden-fixture exploitability.
  - When it fires, fall back to the exact turn solver, which is honest about being slower.
- **Disclose the semantics:** with a CFV leaf, a flop node-lock assumes **equilibrium play from the leaf onward**. Exploit Lab results therefore cannot capture a locked opponent's turn/river leaks. Say so in the UI.

**Q6. Is P1–P4 trying to do too much? What is the minimal vertical slice?** Yes, it is far too much before validation. The strictly minimal vertical slice, at **$0** using your own hardware:
1. Port the turn→river exact solver to native Rust (single-threaded first, then rayon over river subtrees, f32). Add an exploitability threshold to the turn benchmark with *realistic* ranges.
2. Fix the flop solver to re-query the leaf with **current** reaches every k iterations and enumerate turn cards. Add a pure-equity-leaf baseline mode.
3. Build the golden full-game reference (§2, flaw 1) on the desktop overnight.
4. Generate HU turn spots locally. 34 threads at ~13–18 s/spot is **~170k–225k spots/day**, so 3–4 days gives ~500k–700k, with 400-iteration labels on a held-out subset to measure label noise.
5. Train a DeepStack-size MLP on the GTX 1660 Super at 100k / 250k / 500k spots and **plot the scaling curve**. That curve tells you how many spots you actually need, and therefore what to buy.
6. Gate: full-game flop exploitability with the net leaf vs. the equity-leaf baseline on the golden set.
7. **Only if step 6 passes:** rent CPU (or use Darwin) for the larger run.

Tauri, ONNX, ICM, multiway, FlopCFVNet, preflop live solving and hand-history work all wait until step 6 passes.

---

## 4. What the spec completely missed

- **Safe re-solving and street-to-street consistency.** The Playable Table chains flop→turn→river solves, but the spec never mentions a re-solving gadget (DeepStack continual re-solving / CFR-D-style). Without one, the re-solved turn strategy is inconsistent with the flop strategy, and the 3-street EV-loss ledger compares the player against a moving baseline. At minimum, label this as unsafe re-solving.
- **Leaf queries must use current reaches** (flaw 1). The spec never states this, and the current code violates it.
- **Iterations vs. label noise** (§0). The spec fixes 100 iterations for data generation without measuring convergence.
- **Regret pruning vs. your DCFR parameters.** With β = 0, `river.rs:426` halves negative cumulative regret **every iteration**, so it stays bounded near one iteration's regret. Regret-based pruning's "skip until regret recovers" logic rarely triggers, so expect far less than the claimed 2.5–4×. Either pick β > 0 for pruned runs or drop the claim.
- **Policy-head warm start.** Warm-starting CFR from a strategy alone does little, because DCFR discounts early iterations heavily anyway. Brown & Sandholm's warm-starting requires reconstructing regrets. The "3× faster" claim is unsupported.
- **Determinism across native/WASM/threads.** rayon reductions are order-nondeterministic, wasm SIMD128 and AVX2 sum in different orders, and the spec mixes f64 river with f32 inner subtrees. The 1e-6 parity gates and "atomic deterministic shards" will flake unless reductions are order-fixed, or unless tolerances are explicitly per-precision.
- **rayon on wasm32** needs SharedArrayBuffer, COOP/COEP headers and `wasm-bindgen-rayon`. That breaks the crate's "zero-dependency" property. cfg-gate threading out of the wasm build.
- **ONNX Runtime packaging on Windows.** The CUDA EP drags in large CUDA/cuDNN DLLs and couples you to driver versions. DirectML's long-term status is uncertain (check Microsoft's current guidance before betting on it). For a 3–8M-param MLP, **CPU inference is enough**: use ORT CPU or a pure-Rust GEMM, and drop GPU execution providers from v1 entirely.
- **Preflop "live custom solving < 200 ms" via FlopCFVNet.** A preflop solve needs leaf values for ~1,755 canonical flops per leaf per iteration, unless FlopCFVNet is a DeepStack-style *auxiliary* net that already averages over flops, and the spec doesn't say which. 9-max preflop is also multiway, which HU postflop nets can't back.
- **Hand-history "exact bb/100 EV loss."** You never know villain ranges, so the result is EV loss *relative to assumed ranges*, not exact EV loss. GGPoker histories also have quirks (run-it-twice, hidden cards). Pool MDA stats need on the order of thousands of observations per node to reach ±2–3%. Label the outputs accordingly.
- **Evaluation metric.** Unweighted per-combo MAE hides the errors that matter. Report range-weighted MAE, worst-decile MAE, per-slice results, and, as the primary metric, **downstream exploitability** on the golden set.

---

## 5. Recommended cut / simplification list (defer to v2)

| Cut | Why | v1 replacement |
|---|---|---|
| Cross-attention `TurnCFVNet` | Training and inference cost are infeasible on the target hardware (flaw 2) | DeepStack/ReBeL MLP, ~3–8M params |
| 3-seed ensemble + ensemble OOD guard | 3× cost for a weak OOD signal | 1 model + range-space OOD score + exact fallback |
| `Turn3WayCFVNet`, `Turn4WayCFVNet` | Ill-posed targets (flaw 4) | Exact 3W river CFR + labeled heuristics |
| `icm_head` residual ICM net | Can't represent the nonlinearity; general-sum (flaw 5) | Exact M-H terminal utilities in exact solvers; NashConv gate |
| `FlopCFVNet` + live custom preflop | Depends on an unvalidated TurnCFVNet; latency is implausible | Keep the existing anchored preflop tables |
| Auxiliary policy head | Unsupported warm-start claim | Plain DCFR warm start from the previous solve's regrets (Exploit Lab edits) |
| Tauri 2.0 + ONNX Runtime + GPU EPs | Packaging work with no accuracy payoff | Keep the web/WASM app; ship native only after the slice passes |
| Hand-history batch audit / pool MDA | Separate product; needs range assumptions | v2 |
| 10M + 2M spot cloud run | Size unknown until the scaling curve exists | Local 500k–700k + scaling curve, then decide |
| Exact "48-river" hard mining at 100 iterations | Expensive *and* under-converged | Fewer spots at 400+ iterations with random (unbiased) river sampling |
| Latency targets in the spec table | Off by 10–1000× | Replace with numbers measured by `rbench` and the native turn port |

**What stays in P1:** native Rust turn→river exact solver, the corrected flop depth-limited solver (current-reach leaf queries), golden full-game reference + exploitability gate, local data generation, MLP training on the 1660 Super, and the scaling curve. That is one milestone, it costs **$0**, and it answers the only question that decides whether the remaining ~$150–800 and P2–P4 are worth spending.
