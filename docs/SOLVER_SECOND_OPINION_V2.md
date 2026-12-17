# Riverline Solver: Second Opinion on Master Plan V2

Date: 2026-12-18. Branch `feat/solver-audit-fixes` at `53ca9e8`. Scope: `docs/SOLVER_CRITIQUE_HANDOFF_V2.md`, `docs/SOLVER_MASTER_PLAN_V2.md`, `crates/riverline-solver/src/flop.rs`, `crates/riverline-solver/examples/datagen.rs`, `tools/train_turn_mlp.py`, plus the parts of `turn.rs`, `river.rs` and `tools/solve_flop_with_mlp.py` those files depend on.

Tags: **[code]** read in the source, with file:line. **[measured]** a command I ran, with its output. **[model]** arithmetic or derivation from the code. **[judgement]** my opinion. **[unverified]** a claim nobody has measured.

Every measurement ran on this laptop (Intel Core Ultra 9 185H, 22 threads) on 32 spots. Read those numbers as ratios between arms, not as absolute throughput. Scripts and the patched crate copy are in the session scratchpad. I changed nothing in the repository except this file.

---

## 0. Verdict

Do not spend the AWS money yet, and do not ship the Rust flop solver yet.

- **One fix makes datagen about 2x cheaper and its labels about 3x less noisy.** It is one line per file, and it must land before `golden_v2` is generated (finding F5).
- **The Rust flop solver (`flop.rs`) has three defects that each bias its output.** None is covered by a test, and none would be caught by the Wave 1 Colab benchmark, because that benchmark runs a different solver (Python). The defects are F1, F2 and F3.
- **Three V2 claims are stronger than the code supports:** "0.000% accuracy loss, verified by unit tests" for the turn collapse, "single oracle call serves both players (2x)", and the `$35–55` for 500k spots. See F4, F6 and Q2.

The direction holds up: a DeepSets teacher, a distilled student, `ort`, a unified rake-aware model, and cutting live multiway. What is wrong is the order of steps and the confidence attached to them.

---

## 1. Findings, ranked

### F1. Rust feeds the model turn boards in a suit labelling it never saw in training (blocker)

- [code] `flop.rs:39-56` `canonical_suit_perm` picks the suit permutation that makes the sorted 4-card board lexicographically smallest. Its doc comment says this matches `train_turn_mlp.py`.
- [code] `train_turn_mlp.py:95-116` `board_canonical_and_stabilizer` uses a different rule. It orders suits by (card count descending, then ranks descending). Training (`__getitem__`, line 264) and validation (line 522) only ever encode boards in that frame, or in its stabilizer when augmenting.
- [measured] `python canon_check.py`, run over all 270,725 four-card boards:
  ```
  turn boards 270725 rust!=python canonical 214032 (79.06%)
   suit shape (1, 1, 1, 1) mismatch 100.0%
   suit shape (2, 1, 1)    mismatch 94.5%
   suit shape (2, 2)       mismatch 75.2%
   suit shape (3, 1)       mismatch 19.2%
   suit shape (4,)         mismatch 0.0%
  ```
  For example, on `2c 9h Kh Ad` Python puts hearts (the flush suit) on suit 0, while Rust puts clubs on suit 0 and hearts on suit 1.
- [judgement] The flat student `C`, which is what ships, has 2,711 position-specific inputs. On 79% of turn boards it receives a permutation of its input that lies off its training distribution. The DeepSets teacher is mostly suit-invariant, because its per-combo features are suit counts. Its `board_mlp`, however, reads the raw 4-slot `suit_hist`, so it is exposed too. The size of the damage is **[unverified]** but could be large for `C`.
- Why it was not caught [code]: `solve_flop_with_mlp.py:31,233` imports the Python canonicaliser, and no test compares a Rust feature row with a Python feature row.
- Fix: port the Python rule into Rust, which is cheaper than retraining. Then add a golden test that encodes about 50 random (board, ranges) pairs through `encode_record` and through `refresh_leaf` and requires bit-identical rows.

### F2. Flop fold leaves and showdown leaves are weighted inconsistently (blocker)

- [code] `flop.rs:491-529`: a fold terminal pays `payoff * valid_opp` with weight 1.
- [code] `flop.rs:658,693`: a neural turn leaf sums over the turn cards each pair leaves live, with weight `1/49` per card. A disjoint (hero, villain) pair always leaves 45 live turn cards, so every showdown line is scaled by **45/49 = 0.918** against folds. The correct chance weight per pair is 1/45 [model].
- [code] `flop.rs:714,750`: the all-in leaf also uses `1/49`, and it additionally drops any turn whose deterministic river card is held.
- [measured] `python weight_check.py`, all-in weight per random (hero, villain) pair:
  ```
  [48,28,8]  min 0.755 median 0.837 max 0.918 | neural 0.918 | fold 1.000
  [48,44,40] min 0.673 median 0.837 max 0.918 | neural 0.918 | fold 1.000
  ```
- Effect [model]: every line that reaches the turn has its value shrunk by about 8%, and all-in lines by 8–33% depending on the hand pair, while fold equity keeps full weight. This favours folding and bluffing over calling and value betting, by an amount on the order of 8% of the line's value. The plan's target is 1% of the pot.
- The repository already fixed this class of bug on the turn street. `turn.rs:813-815` ("C1 fix") routes turn folds through the river branches so folds and showdowns get the same card-removal scaling. `flop.rs` never received the equivalent fix.
- Fix: weight each live turn by `1/45`. This is exact for any (hero, villain) pair, so no per-pair normalisation is needed. Alternatively, route flop folds through the same per-turn loop, as `turn.rs` does.

### F3. The all-in leaf uses one river card per turn, chosen in a way that is heavily suit-biased (blocker for short SPR)

This answers handoff question 2.2, and the problem is worse than the question assumes.

- [code] `flop.rs:346`: `river = (turn + 7*b_idx + 13) % 52`, where `b_idx` is the turn's index after skipping board cards. That works out to `8*turn + 13 - 7k (mod 52)`, with k the number of board cards below the turn, so **the river's suit is `(1 + k) mod 4`** and is constant across long runs of turn cards.
- [measured] `python allin_rivers.py`:
  ```
  flop A0 K0 Q0: river suit counts {0: 3, 1: 39, 2: 4, 3: 3}   distinct river cards 23 of 49
  flop 20 30 40: river suit counts {0: 33, 1: 10, 2: 3, 3: 3}  distinct river cards 20 of 49
  ```
- [measured] `python fd_check.py`, chance that a 9-out flush draw completes by the river, over all 12,168 two-tone flops:
  ```
  true 0.350 | deterministic min 0.191, median 0.326, max 0.825 | flops off by >10 points: 40.4%
  ```
- The rule is also not equivariant under suit permutations, so it breaks the symmetry F4 relies on.
- Recommended fix [model]: precompute an exact pairwise all-in equity matrix over all 1,176 turn and river pairs once per solve.
  - Size: n by n, with n ≤ 1,081. In f32 that is 4.7 MB.
  - Setup cost: about 1.4 G compare-adds, roughly 0.2–1 s across threads [model, unmeasured].
  - Each all-in leaf evaluation then becomes one dense matrix-vector product (about 1.2 M multiply-adds, under 1 ms).
  - Divide the counts by each pair's own number of runouts, so the result is exact, unbiased and symmetric. This fixes F2 for all-in leaves at the same time.
  - Leave the `allin_entries` buckets in place as a fast path only if a profile shows the matrix is too slow. I expect it will not.

### F4. The turn-collapse claim of "0.000% loss, verified by unit tests" is overstated

- [code] The test at `flop.rs:1143-1190` only checks orbit counts (36, 23, 49). No test compares a collapsed solve with an uncollapsed one.
- [model] The collapse is exact only if, at every leaf and on every iteration, the reaches are invariant under the symmetry group. `flop_symmetry_group` checks this for the priors only (`flop.rs:232`). Symmetric priors stay symmetric through DCFR in exact arithmetic, because regret matching is deterministic and has no tie-breaking. That holds only while every leaf evaluator is equivariant, and the all-in leaf (F3) is not. Once a tree contains an all-in leaf, which all `golden_*` trees do, reaches stop being symmetric. The collapse then evaluates turn `t` against the representative turn's (permuted) ranges.
- Answers to handoff question 1:
  - DCFR tie-breaking: no issue [code].
  - Node-locking added later: the group check must include every locked node's strategy, or the collapse must be disabled under locking [judgement].
  - Non-equivariant flat student: the collapse changes the answer. It applies the representative's output to all members of the orbit, instead of running the model on each member. Arguably that is better (it enforces equivariance), but it is not "0.000%" relative to the uncollapsed solver.
  - Imported or user-edited ranges that are not suit-symmetric: the collapse falls back to 49 rows. That is correct, but it is the common case for hand-history ranges.
- Count correction [model]: a paired rainbow flop such as `Ks Kh 7d` gives **37** orbits, not 36 (s and h swap: 12 orbits, plus d 12, plus c 13). Two-tone flops give 36.
- Typical saving [model]: about 40% of flops are rainbow and get no collapse, about 55% are two-tone (36 rows) and about 5% monotone (23 rows). The average is about 41 rows instead of 49, roughly a **17% saving**, not 25–50%.
- Cheap guard: after each iteration (or each N iterations, for speed), check that leaf reaches are invariant under the group, to a 1e-9 tolerance. If they are not, disable the collapse for that solve and count the event in `stats`.

### F5. Average-strategy weighting is not DCFR, and fixing it is the largest money saver in the plan

- [code] `turn.rs:1055`, `river.rs:432` and `flop.rs:913` all set `strat_weight = (t/(t+1))^gamma` and then do `cum_strat += strat_weight * reach * sigma`. Nothing ever discounts the accumulated sum (grep for `cum_strat ... *=` finds nothing).
- [model] DCFR multiplies the *accumulated* average by `(t/(t+1))^gamma` each iteration, which gives iteration t a final weight proportional to `t^gamma`. Weighting only the current contribution gives weights 0.25, 0.44, 0.56, … rising towards 1, which is close to uniform averaging.
- [measured] I patched `strat_weight = t^gamma` in a scratch copy, which is the telescoped form of correct DCFR averaging. I then ran the same 32 spots with the same seeds; exploitability comes from the solver's own exploitability routine in both arms:
  ```
  golden_v1  original 100 it: 1.05 spots/s, mean_expl 1.147% pot
  golden_v1  patched  100 it: 1.03 spots/s, mean_expl 0.190% pot
  golden_v1  original 200 it: 0.55 spots/s, mean_expl 0.544% pot
  golden_v1  patched  200 it: 0.56 spots/s, mean_expl 0.055% pot
  golden_v2  original 200 it: 0.14 spots/s, mean_expl 0.744% pot
  golden_v2  patched   60 it: 0.51 spots/s, mean_expl 0.866% pot
  golden_v2  patched  100 it: 0.30 spots/s, mean_expl 0.359% pot
  ```
- Consequence: `golden_v2` with the fix at 100 iterations is **2.1x faster and has about half the label noise** of the current code at 200 iterations. The 1.80% teacher error measured on `golden_v1` contains label noise of about 0.5% at 200 iterations (and less in the 400-iteration validation set). Part of the teacher-versus-truth gap is therefore label noise.
- The same change applies to the live flop solver (`flop.rs:913`), where it buys convergence directly.
- Caveats: 32 spots on one machine. Check on 500 spots, including the 400-iteration validation configuration, before locking it in. Never mix shards generated before and after the fix, and regenerate the validation set with it.

### F6. "Single oracle call serves both players (2x)" measures 1.43x

- [code] At the default `leaf_tol = 0`, a cached leaf is reused only when both reach vectors are bit-identical (`flop.rs:638-643`). Updates alternate: player 0's regrets change before player 1's traversal, so any leaf below an OOP decision sees different OOP reaches in the second pass.
- [measured] Scratch crate `cachecheck`, 50 iterations on a mock oracle:
  ```
  SPR 5:   neural leaves=5 oracle_calls=350 cache_hits=150
  SPR 0.8: neural leaves=3 oracle_calls=211 cache_hits=89
  ```
  That is a 30% hit rate, so 1.43x rather than 2x. A real 2x needs simultaneous updates (compute both players' CFVs from one leaf evaluation, then update both regret tables), which is a deliberate algorithm change. Alternatively, accept `tol > 0` after the Wave 1 sweep.

### F7. The Wave 1 "Real Flop Benchmark" measures a different solver from the one that ships

[code] `tools/solve_flop_with_mlp.py` differs from `flop.rs` in five ways:

| | Python benchmark | Rust `flop.rs` |
|---|---|---|
| Canonical frame | Python rule, with average over the stabilizer G | Rust rule (F1), no G averaging |
| Chance weight | Divides by the hero's own valid-turn count (`cnt`) | `1/49` (F2) |
| All-in leaves | Sent to the network at SPR 0, outside training (min SPR 0.35) | Deterministic river (F3) |
| Leaf refresh | Exponential moving average of reaches, refresh every 5, 2% prior floor | Exact reaches, optional tolerance |
| Rake, symmetry collapse | Neither | Both |

[judgement] The Python numbers tell you how good the model is inside a reference solver. They say nothing about what desktop users get. The ship gate has to be `flop.rs` driven through the real `ort` oracle against `golden_flop` exact best response, which means a Rust harness, not Colab. The same applies to the validation metric: the reported 1.80% and 2.57% include averaging over the stabilizer G at test time (`train_turn_mlp.py:519-536`), which the runtime never does.

---

## 2. Answers to the seven questions

### Q1. Heavy distillation: data-bound or architecture-bound?

- [unverified] The existing data cannot separate the two. You have one student at 3x synthetic rows. What would separate them is a learning curve: hold 768x4 and 1536x6 fixed and train on 1x, 3x, 6x and 12x teacher-labelled rows (about 10–15 CUs). Report two errors for each:
  - Student-versus-teacher error on held-out synthetic inputs. If this still falls roughly by a constant factor per doubling, you are data-bound.
  - Student-versus-truth error on the validation set. It is bounded below by the teacher's 1.80%, and every synthetic row inherits the teacher's error.
- [judgement] I expect part of each. A flat MLP has to learn blocker structure separately for each of 2,652 output rows, and F1 shows it is also fragile to labelling. Do not plan around reaching "about 2.0% at 768x4" until the curve says so.
- [model] Compute per turn row:

  | Model | Multiply-adds per row |
  |---|---|
  | Teacher B (W=128, 2 rounds) | about 227 M (6.2x the 36.6M flat, despite 0.32M params) |
  | Compact DeepSets (W=64, 1 round) | about 43 M |
  | 1536x6 flat | about 36.6 M |
  | 768x4 flat | about 8.8 M |

  A compact DeepSets student therefore costs about as much as the current student and about 5x as much as 768x4. It might win on accuracy, but it will not win on latency. Test it only as an accuracy arm. Its suit invariance also makes it the most robust choice if F1 is fixed late.

### Q2. AWS cost and golden_v2 multiplier

- [measured] River-subtree nodes per river card, v2 against v1: 4.3x at SPR 0.5, 5.0x at 2, 4.6x at 5, 4.9x at 10 and 5.5x at 25. Throughput at 200 iterations with v1's SPR/pot box: **3.3x slower** (0.45 against 0.14 spots/s on the same 32 spots), and with higher exploitability (0.744% against 0.544%). The planned v2 box (SPR up to 25, pot up to 120) is heavier than what I measured. Assume 3.5–4x.
- [model] Starting from the owner's 18 thread-seconds per v1 spot on the 5700X:
  - Current code: v2 is about 60–70 5700X-thread-seconds per spot, so 500k spots is about 8.3–9.7k 5700X-thread-hours. On a 64-vCPU instance, assuming 1.0–1.5x a 5700X thread per vCPU [judgement], that is about 90–150 instance-hours. At an assumed spot price of $0.7–1.5 per hour [unverified], **about $60–225**.
  - With the F5 fix at 100 iterations: about 40–70 instance-hours, **about $30–105**.
  - So the plan's $35–55 for 500k only becomes plausible after F5, and $75–100 for 1M is optimistic even then.
- [judgement] Graviton (c7g) against Zen 4 (c7a): unknown for this code. `turn.rs` river subtrees are already f32, and the turn street is f64. Per-core Zen 4 is usually faster, and Graviton is usually cheaper per vCPU. **Run each for one hour on `golden_v2` with `--spots 2000` (about $3 in total) and pick by spots per dollar.** Also check c8g and spot-price history in the chosen region. The plan's $0.55 per hour for c7g.16xlarge is [unverified] and looks low.

### Q3. f32 inner loops and per-board amortisation before spending?

- [code] River subtrees, which do almost all the work, are already f32 (`turn.rs:1-2`, `traverse_river_f32*`). Converting the f64 turn street gains little. Skip it.
- `--variants-per-board` amortises branch and template building. Profile first. It is probably small next to 100–200 iterations [unverified].
- Do F5 first: one line, measured 2x, with lower noise. That is the only engineering worth doing before the burst, apart from the F8 checklist below.

### Q4. Multiway layers A and B

- **Layer A** (exact 3-way river CFR):
  - [model] With three players, CFR does not converge to a Nash equilibrium in general. Equilibria are not unique and do not give a safe recommendation, and there is no single exploitability number to report. "Eliminates heuristics completely" is false.
  - [judgement] Speed: a 3-way showdown with card removal costs O(n^2) per terminal rather than O(n log n). Under 2 s is plausible for narrow ranges and doubtful at full width [unverified].
  - Badge: Estimated.
- **Layer B**: the split-MDF formula `1 - (1 - MDF)^(1/(k-1))` assumes each opponent folds independently, with equal burden, to a bet that is a pure bluff. Real 3-way play breaks that in several ways [judgement]:
  1. Overcallers get a better price, so the last player defends wider, not narrower.
  2. A player squeezed between bettor and caller defends much tighter, so the burden is unequal.
  3. Calling ranges are not "the top X% by equity". Draws call, and the nuts often raise.
  4. Check-raises and protection raises change the bettor's EV in ways the formula ignores.
  5. Fold decisions are correlated through shared blockers and through information in the earlier action.
  6. The EQR multipliers (1.05–1.15 and so on) are invented constants. Multiplying exact equity by them gives a number that looks exact but is heuristic. That breaks the honesty rules in AGENTS.md section 4 ("equity is not EV", no EV figures from heuristics). A softmax "mixed strategy" fabricates frequencies.
- Guardrails that make it trustworthy [judgement]: split the output by kind of statement.
  - **Exact:** multiway equity against the stated ranges with card removal, the pot odds, and the *collective* break-even fold frequency for a bluff, `s/(P+s)`.
  - **Estimated, with the assumption printed:** the per-opponent split.
  - **Never:** an EV or a frequency derived from the EQR constants.
  - Drop "zero-hallucination" and "never recommends suicidal bluffs"; neither can be proven.

### Q5. Exact push/fold with ICM, 9 players, under 300 ms

- [model] One Malmuth-Harville evaluation by dynamic programming over subsets costs O(N^2 * 2^N): about 41k operations for N = 9, which is microseconds. ICM is not the bottleneck.
- The blow-up comes from caller subsets: with 8 players left to act, there are up to 255 subsets of callers, each needing multiway all-in equities by hand class. Pairwise tables (169^2) and three-way tables (169^3, about 4.8M entries) are fine. Four-way tables (169^4, about 816M) are not.
- Sub-second is realistic with:
  - at most 2 callers (about 37 subsets),
  - precomputed 2-way and 3-way hand-class equity tables,
  - an ICM cache keyed by the resulting stack vector,
  - fictitious play over 169 classes and 9 positions,
  - [judgement] which is what commercial ICM tools do.
- "99.9% exact" is not a measured figure. Badge it as exact *within a stated model*: push/fold only, at most N callers, hand-class equities, ICM. It is not a tournament truth.

### Q6. Preflop anchors calibrated against the flop solver

[judgement] Calibrating 6-max and 9-max preflop realisation against a heads-up flop solver is partly circular: multiway pots (squeezes, cold calls, limps) are exactly what the heads-up flop solver cannot see. The error against commercial preflop solves is **[unverified]** and cannot be estimated without a licensed reference. Ship it as Estimated, and record any outside reference's licence first (AGENTS.md section 6.6).

### Q7. Traps that could invalidate golden_v2 or block Wave 1

1. **F5 before datagen.** Otherwise you pay about 2x for noisier labels. Regenerate the 400-iteration validation set with the fix too.
2. **Abstraction is not part of the model input.** The record header carries `abstraction_id` [code `datagen.rs:401`], but the 2,711 features do not. Model metadata must carry it, and the runtime must refuse a flop tree whose sizes differ from training.
3. **Seed ranges.** Validation uses spot indices from 9,000,000. Keep every training box's `seed_offset + spots` below that, and record the offsets in the manifest.
4. **Leaf distribution shift.** Training ranges are synthetic (realistic, recursive, node-locked). Flop-reached turn ranges are a different distribution, and the 1.80% says nothing about them. Fold the on-policy round (Layer C1) into v2 rather than v4. The F1-corrected Rust flop solver can harvest those ranges.
5. **Adaptive stopping.** At 200 iterations with the current code, v2's mean exploitability (0.744%) is above `--target-expl 0.7`, so most spots run to the cap. After F5, a target around 0.3–0.4% with a cap of 150 is the sensible setting [judgement; measure on 500 spots].
6. **Shipping Wave 1 means F1, F2 and F3 are fixed first**, plus a Rust-side benchmark against `golden_flop` (F7). Push/fold is independent and can ship first.
7. **`ort` is a new dependency.** It needs the owner's yes and a licence record (AGENTS.md section 6.1 and 6.6). The plan marks it pending. Keep it that way until then.

---

## 3. Recommended order

1. **Fix F5** (averaging, three files). Re-measure the table above on 500 spots. Cost: $0, about 1 hour.
2. **Fix F1** (port the Python canonical rule into Rust, with a feature-parity golden test). **Fix F2** (`1/45` weight, or route folds through the turn loop). **Fix F3** (exact all-in matrix). **Add the F4 guard and an equivalence test** comparing collapsed and uncollapsed solves on symmetric priors with no all-in leaf. Cost: $0, 1–2 days.
3. **Build a Rust benchmark harness:** `flop.rs` plus the `ort` oracle against `golden_flop` exact best response, on 8 or more flops. This becomes the ship gate. Run the Python benchmark alongside as a model-quality reference only.
4. **Run the distillation learning curve** (Q1). Cost: about 15 CUs.
5. **Benchmark c7g against c7a for one hour each** (about $3). Then run the burst on the cheaper one, with F5 in, the v2 abstraction in the model metadata, and validated seed ranges.
6. Push/fold can ship in parallel with steps 2–5, badged as exact within its model.

## 4. Not checked

- `golden_flop.rs`, `src-tauri` (the `ort` wiring, the RLM2 container, the trust field), `distill_turn_student.py`, `int8_quantize.py`, `validate_turn_model.py`, `tools/datagen-cloud.sh`.
- The real accuracy damage from F1 on the shipped model. That needs the model weights and a Rust harness.
- Absolute datagen throughput on c7g or c7a. Only laptop ratios were measured.
- That the patched averaging lowers exploitability on the 400-iteration validation configuration as well. Measured at 100 and 200 iterations only.
- The real gates: `npm run typecheck`, `npm test`, `golden`, `check:raw`, the audits. Not run: this change is documentation only.
