# Riverline solver: what is real, what is feasible, how it compares (2026-12-12)

Companion to `SOLVER_PLAN.md`, `SOLVER_SECOND_OPINION_AUDIT.md` and `SOLVER_AUDIT_ADDENDUM_WEAKNESSES.md`.

Evidence tags used throughout:
- **[owner]** a number the owner measured and reported (not re-run by me).
- **[measured]** run on the audit laptop in this project (Intel Core Ultra 9 185H, 8 threads used). Ratios carry over to the owner's desktop; absolute times do not.
- **[code]** read from the repository.
- **[model]** arithmetic from stated assumptions. A guess with numbers attached, not a result.
- **[memory]** about competitors, from general knowledge (cutoff June 2026). Prices, features and accuracy claims change; verify before quoting publicly.
- **[judgement]** my assessment.

---

## 1. Honest status today

| Piece | State | Evidence |
|---|---|---|
| Hand evaluator, 1,326-combo river DCFR (arbitrary ranges, bet trees, node locks) | Works. Under 0.25% pot exploitability in under 0.5 s | [owner] |
| Turn to river exact DCFR | Works on `golden_v1` tree. Mean exploitability 0.65% pot at 200 iterations | [owner]; reproduced 0.651% on 100 spots [measured] |
| Datagen throughput | 0.77 spots/s on 14 threads (5700X); 0.38 spots/s on the audit laptop; `rich_v1` (two sizes) costs 2.0x per spot | [owner] for the first, [measured] for the other two |
| Neural turn oracle | 3.57% pot range-weighted error on in-distribution validation, R-squared 0.969 | [owner] |
| Neural flop solve | Plumbing exists and is tested with fake models. **No trained model has been run through a flop accuracy test.** The accuracy of a neural flop solve is unknown today | [code] |
| Push/fold, ICM, preflop anchors, multiway | Reference scripts exist (`pushfold_exact.py`, `icm_exact.py`, `preflop_eqr_solve.py`); not shipped as a live engine | [code] |

The single most important sentence in this document: **the flop, the part people compare solvers on, has not been measured yet.** Everything below about flop accuracy is a forecast.

---

## 2. Street by street

### 2.1 River
- **How:** exact DCFR on the real river tree with your own ranges.
- **Numbers:** under 0.25% pot in under 0.5 s [owner].
- **Versus competition:** at parity. Pio, GTO+, GTO Wizard all solve rivers essentially exactly [memory]. Rivers are the cheapest street, so every tool is good here.
- **Quirks:**
  - "Exploitability" is measured inside the bet sizes you gave it. Real opponents can bet other sizes. Every tool shares this.
  - Equal-EV hands (indifferent hands) get arbitrary mixes. Teaching text must not say "bet 37%" for a hand whose bet and check EVs differ by 0.01% pot.
  - Node locking works, so "what if villain never folds" is supported.
- **Verdict:** fully deliverable, already there.

### 2.2 Turn
- **How:** exact turn to river DCFR (`TurnSolverCore`), 46 river branches under every turn leaf, exact suit collapse.
- **Numbers:** about 18 thread-seconds per spot on the 5700X [owner, derived from 0.77 spots/s on 14 threads]; the handoff quotes 2-8 s wall clock on the desktop with all cores. 0.65% pot at 200 iterations [owner].
- **Versus competition:** slower than a cloud farm, comparable to Pio on a desktop; adequate for a study tool. Not comparable to GTO Wizard's precomputed instant turns [memory].
- **Quirks:**
  - Cost grows with ranges, number of bet sizes and depth. Going from 1 size to 3 sizes plus an overbet multiplies cost by roughly 2.5-4x [model; `rich_v1`'s 2.0x for two sizes is the only measured point].
  - Turn exact solve is also what generates training data for the neural net, so every improvement to turn speed is also an improvement to datagen cost.
- **Verdict:** deliverable as the "Deep Solve" backup; users wait seconds, not milliseconds.

### 2.3 Flop (the hard one)

**Two tiers:**
1. **Exact flop.** Solving flop to river exactly needs memory and time that scale roughly with (range size) x (tree size) x 49 x 48. Commercial solvers do it with 16-64 GB of RAM in minutes to hours [memory]. The repo budgets 32 GB for `R <= 400` [code, docs]. On a typical 16 GB laptop this is out of reach for full ranges. It is reachable for low SPR (about 3.5 and below) because trees collapse (owner quotes 8-25 s).
2. **Neural-leaf flop** (the "Fast solve"). Solve the flop betting exactly, but replace "everything after the turn card" with the turn oracle. This is DeepStack's method, which the audit assumes and the repo implements.

**How accurate will the neural-leaf flop be? Forecast, not result.**
- Flop exploitability scales roughly linearly with the oracle's error, not with 1/sqrt(49): errors are correlated through one network, and the solver exploits leaf errors adversarially [judgement, standard result for depth-limited solving].
- So expect flop exploitability somewhere between 0.3x and 1.0x the oracle's error [model, wide range on purpose].

| Scenario | Turn oracle error (range-weighted, % pot) | Flop exploitability forecast (% pot) |
|---|---|---|
| Today's 105k-spot flat MLP | 3.6 [owner] | 1.1 to 3.6 |
| + valid-opponent projection and architecture gain (1.3-2x, unproven) | 1.8 to 2.7 | 0.5 to 2.7 |
| + about 330k `golden_v2` spots from the $35 budget, flat MLP | about 2.8 | 0.8 to 2.8 |
| + about 330k spots and a better architecture | 1.4 to 2.2 | 0.4 to 2.2 |
| 1M `golden_v1`-size spots, flat MLP (what the old plan hoped for) | about 2.2 | 0.7 to 2.2 |
| Commercial solver, converged | n/a | 0.1 to 0.5 [memory] |

**What 1-2% pot means in practice [judgement]:** a flop strategy 1% pot exploitable gives a perfect exploiter 0.065 bb per spot at a 6.5 bb pot. A strong human regular's strategy is probably many times more exploitable than that. So the strategy is "excellent for studying and far better than most players", but it is **not** "indistinguishable from a commercial solve". Experts comparing side by side will see disagreement in close spots.

**Quirks specific to the neural-leaf flop:**
- **Tree coupling.** The leaf value says "what happens at the start of the turn under the turn bet tree used in training". Flop players cannot choose different turn sizings than the net's tree. A model trained on `golden_v1` (66% + all-in) used with a 33/75/125 turn tree is silently wrong; the new model manifest and the `abstraction` check exist to refuse that.
- **Rake.** The net is rake-free. Raked solves now return an error instead of wrong numbers. Cash games need a raked model (more training data variety and a corrected projection target).
- **Zero-sum projection.** The old projection used the wrong weights (mean 1.1%, max 6.9% pot violation on real labels); fixed for future training. The effect on accuracy is unmeasured until a retrain.
- **Coverage box.** The net saw pots 4-40 bb and SPR 0.35-10 at the turn. A deep flop can reach turn SPR above 10 or pots above 40 bb. These now count as out-of-box leaves and drive the `trust` flag.
- **Suits.** Training uses exact suit canonicalization with 24x augmentation, so suit-asymmetric ranges are fine.
- **Chance averaging.** Leaf value is a uniform average over 49 turn cards, which matches the real game.
- **Batch cost.** One oracle call is 49 rows. With `ort` INT8 at 8 threads, 5.4 ms per call [measured]. Default exact mode makes 2 x leaves calls per iteration.
- **Correction to an earlier statement of mine:** at the default exact setting (`leaf_refresh_tolerance = 0`) the new cache saves almost nothing, because the two players' passes see slightly different reaches. The 2x and larger savings appear only when a tolerance above 0 is validated against exact solves (plan step 3).

**Latency forecast (`ort` INT8, 8 threads, 5.4 ms per call) [model]:**

| Setup | Calls per 100-iteration solve | Time |
|---|---|---|
| `golden_v1` tree (about 5 leaves), exact mode | 2 x 5 x 100 = 1,000 | about 5.4 s |
| same, tolerance validated for 5x fewer calls | about 200 | about 1.1 s |
| 3-sizing tree (about 13 leaves), exact mode | 2,600 | about 14 s |
| same, 5x fewer calls | about 520 | about 2.8 s |
| `tract` FP32 (112 ms per call [measured]), exact `golden_v1` | 1,000 | about 112 s |
| `tract` INT8 (3,979 ms per call [measured]) | n/a | unusable |

The "under 1.5 s" goal is reachable only with `ort` INT8, a validated lazy-refresh tolerance, and the smaller tree.

**Verdict:** deliverable as an "Estimated" fast mode with honest error bars from the first training round. The method itself is the same family GTO Wizard's engine uses and reaches commercial accuracy there (section 9). The first $30-40 of cloud spend will not close the gap; months of free desktop datagen plus a better architecture plausibly can (section 9).

### 2.4 Multiway (3+ players postflop)
- **What exists:** nothing production grade. The plan lists an exact 3-way river, about 50 pre-solved 3-way flops, and an "Estimated" fallback.
- **Why it is hard:** there is no unique equilibrium in multiway games, exploitability is not a meaningful measure, and tree size explodes. Even MonkerSolver uses heavy abstraction [memory].
- **Competition:** a few tools offer multiway with abstraction; GTO Wizard has been adding multiway solutions [memory]. This is a field where nobody is "exact".
- **Verdict:** Riverline can offer a limited, clearly labelled set: exact 3-way river, a handful of curated flops, everything else Unavailable or Estimated. Do not promise parity here. The honesty rules in `AGENTS.md` (no Exact badge) already fit.

### 2.5 Preflop anchors

**How:** solve a preflop-only game over 169 hand classes with an equity-realization model (EQR) standing in for postflop play, at a grid of stack depths per table format, then interpolate in between.

- **Cost:** tiny. This is minutes to hours of CPU, not part of the $30-40 problem [judgement].
- **Accuracy limits:**
  - The solve itself is clean. **The error lives in the EQR model**: how much equity each hand class realizes postflop in position vs out of position. A real solver (or GTO Wizard) solves preflop against actual postflop play; EQR approximations shift marginal hands.
  - Expect core ranges (premiums, trash) to agree with commercial charts; boundary hands (the last 5-10% of an opening range, 3-bet bluff mixes, 4-bet frequencies) to differ by single-digit percentage points [judgement; no data yet].
  - "99% accuracy" cannot be defined without a reference. Use a named benchmark (see section 6).
- **Interpolation (between solved stack depths):** frequencies move smoothly with depth except at thresholds (where 3-bet shoves replace 3-bet calls, where limping appears, around 20-25 bb). Linear interpolation of frequencies between anchors 10-20 bb apart is fine above about 40 bb, and risky below about 25 bb [judgement]. The plan's dense ladder below 25 bb should be dense or replaced by the live push/fold engine.
- **Extrapolation (outside the grid):** refuse. Anchors cover HU 5-300 bb, 6-max 20-300 bb, 9-max 20-200 bb, MTT 5-100 bb in the plan. Outside, return Unavailable, do not guess.
- **Off-grid raise sizes:** sizing translation maps a raise to the nearest solved size. Its error has never been measured; do it on a handful of spots solved at both sizes.
- **Antes and straddles:** antes change pot and effective depth; cheap to include in the grid. Straddles and unusual blind structures multiply anchors; support only if the owner wants them.
- **ICM in preflop:** MTT preflop needs ICM-aware solving (different from cash). HRC and ICMIZER specialise here [memory].
- **Verdict:** deliverable and the best value per dollar. Competitive for cash formats at normal depths. Weaker than HRC-class tools on ICM/PKO details.

### 2.6 Push/fold and ICM
- **How:** exact Nash computation over 169 classes with Malmuth-Harville ICM, live.
- **Accuracy:** 2-player is exact. 3+ players use iterative best response; multiway equities for 5+ players use enumeration or sampling, so very large tables carry small Monte Carlo noise [judgement]. Equilibria are not always unique in 3+ player games; competitors have the same property.
- **Speed:** under 300 ms is plausible for typical cases [judgement; the target in the handoff, unmeasured here].
- **Competition:** at parity with ICMIZER/HRC-class tools for chip EV and standard ICM [memory]. Bounty (PKO) and satellite structures are product extensions HRC supports; Riverline would need them added.
- **Verdict:** the strongest quick win. Cheap, exact, and what many MTT players use daily. No cloud spend needed.

### 2.7 Different setups: coverage matrix

| Setting | Exact river/turn | Neural flop | Preflop anchors | Push/fold |
|---|---|---|---|---|
| Heads-up postflop, chip EV | Yes | Yes (Estimated) | Yes | Yes |
| Any stack depth / SPR | Yes | Inside trained box; outside flagged | On the grid | Under about 20 bb |
| Antes | Yes (pot/stack) | Yes (pot/stack) | Yes | Yes |
| Rake | Yes (river/turn), solver handles it | **No, refused** (needs raked model) | Needs EQR re-solve per rake | n/a |
| Custom bet sizes | Yes | **Only the tree the model was trained on** | Translated | n/a |
| ICM / payouts | River only via ICM terminals; not turn/flop | **No** | Separate ICM solve | Yes |
| PKO / bounties | No | No | No | Not yet |
| Multiway postflop | 3-way river only (plan) | No | Preflop multiway only | Yes (up to 9) |
| Straddle, short deck, PLO | No | No | No | No |

The request "every setting must be possible in any mode" cannot be met by a single network. It can be met by the capability contract: each setting is routed to the best engine available (exact, then neural, then translated), labelled with its tier, and refused when none applies. The brain will therefore never be ahead of the UI by being silently wrong; it will sometimes say "not available here".

### 2.8 Interpolation and extrapolation, in one place
- **Inside the trained box** (pot 4-40 bb, SPR 0.35-10 for turn leaves today): networks interpolate well. Error is roughly uniform, a bit higher on paired and extreme boards [unmeasured; the stratified validator will tell].
- **Outside the box:** networks extrapolate badly and silently. Counters now exist (`outOfBoxRefreshes`, `trust = out_of_distribution`, optional OOD score). Rule: out of box means exact fallback if affordable, else Unavailable. Never fill the gap by trusting the net.
- **Between preflop anchors:** interpolate frequencies, not actions, and only between anchors the same game tree shape (same raise count).
- **Between bet sizes:** translation (map to nearest trained size). Accuracy has not been measured.
- **Between stack depths postflop:** the SPR input is continuous; fine inside the box.

### 2.9 The "walk hand by hand" brain
- Each street narrows ranges by Bayes using the strategy that was actually played. This is the correct architecture and the right product idea.
- **Error compounds** (judgement): a preflop anchor error changes the starting range; a flop strategy error changes the turn range; the turn net sees that range as input. Each step is a small perturbation, but it is not self-correcting. This is another reason to keep exact solves available at every street.
- **1,326 vs 169:** preflop anchors are by hand class; flop and later need combos. Mapping class frequencies to combos uniformly loses suit-specific information (for example which suited combos a player 3-bets). Usually small; worth testing on a few spots.
- **"Never" and "unknown":** a range weight of zero must stay zero. The honesty rules (unknown is not fold) apply to every street.

### 2.10 Natural-language teaching (no runtime LLM)
- The engine produces facts: frequencies, EV gaps, range advantage, equity distribution, board texture class. A template layer turns facts into sentences.
- **What is feasible:** concept-level teaching at strong-regular level: why c-bet small on dry boards, who has range advantage, which hands are bluff candidates (blockers, backdoors), when sizes change. These need aggregate statistics (not 0.1% EV gaps), so the 1-2% pot error is tolerable.
- **What is not feasible yet:** claims that depend on tiny EV differences ("check is 0.3% pot better than bet with this combo"), or exploit adjustments against a specific opponent (needs node locking on top of an exact or validated solve).
- **Rule that keeps it honest:** the teacher only states a conclusion when the EV gap exceeds the measured error for that spot class; otherwise it says "close, either is fine".
- **High-level play:** achievable for common structures (single-raised pots, 3-bet pots, standard depths). Weak at ICM-heavy spots, multiway, exotic sizings, deep stacks above the trained box.

### 2.11 Quirks that apply to every solver (ours and theirs)
- **Equilibrium is not "best against humans".** A solver strategy is unexploitable, not maximally profitable. A teaching tool should say so.
- **Abstraction error.** Restricting bet sizes costs EV that "exploitability in the abstraction" does not report. More sizes means a better approximation and a bigger tree.
- **Mixed frequencies with tiny EV differences are noise-sensitive.** Two runs of any solver differ here.
- **Determinism.** INT8 kernels can differ slightly across CPU instruction sets. Use FP32 for golden tests; INT8 only in production [judgement].
- **Convergence is a dial.** Every number is "at N iterations". Commercial tools run until 0.1-0.5% pot; the Riverline datagen stops at 200 iterations (0.65%) because the net is the bottleneck, not the labels.
- **Memory, not just speed.** Exact flop memory grows with range size squared; the documented budget is 32 GB at 400 combos.
- **Seeds and reproducibility.** Datagen is deterministic per spot index; the new shard manifest records everything needed to regenerate.

---

## 3. Before vs after vs competition

"Planned" means the handoff plan. "Now" means after the audit fixes and the revised plan. "Competition" is [memory] and approximate.

| Capability | Planned (handoff) | Now (revised, honest) | Competition |
|---|---|---|---|
| River exact | under 0.25% pot, under 0.5 s | same | same |
| Turn exact | 2-8 s | same | seconds to minutes; precomputed instant at GTO Wizard |
| Flop, exact | low SPR only, 8-25 s | same | Pio / GTO+: minutes, any SPR, 16-64 GB RAM |
| Flop, fast neural | under 1.5 s at 0.5-0.9% pot | about 1-5 s at 0.4-2.8% pot, labelled Estimated, exact fallback when out of distribution | GTO Wizard: seconds, claims near-exact [memory] |
| Training spots for $30-40 | 750k-1.2M | 100-330k (`golden_v2`), up to 1M only for the cheap tree | n/a |
| Turn oracle error | 1.3-1.6% pot hoped | 1.4-2.8% forecast, depending on architecture gain | n/a |
| Model protection | AES-GCM, key from UI | AES-GCM plus authenticated manifest; raises the bar but cannot prevent extraction by a determined user | cloud tools keep models server-side |
| Safety if the net is wrong | planned OOD fallback (not implemented) | `trust` flag, out-of-box counter, OOD output; UI must route to exact solves | n/a |
| Rake | one oracle for cash and MTT | refused for now; needs a raked model | GTO Wizard has rake-specific solutions [memory] |
| Preflop | dense anchors, 98-99% "accuracy" | anchors with a named reference; EQR limits boundary accuracy | solver-derived charts at GTO Wizard; Monker |
| Push/fold and ICM | exact, under 300 ms | same; add PKO later | ICMIZER, HRC: at parity |
| Multiway | exact 3-way river, 50 flops | same, clearly Estimated/Unavailable | limited commercial multiway |
| Price | free forever | free forever | subscriptions or paid licenses |
| Offline | yes | yes | Pio/GTO+ offline; GTO Wizard online |

---

## 4. Budget feasibility

Resources: about 585 Colab compute units (training is cheap: about 0.9 CU for 105k spots on an A100, so roughly 9-10 CU per million) plus $30-40 of CPU rental (about 48 h of a 128-vCPU node).

| Goal | Fits the budget? | Notes |
|---|---|---|
| Train specialist or unified model on 300k-1M spots | Yes (CUs are plentiful) | The limit is data, not training |
| Generate 1M `golden_v1` spots | About 55-90 h of a big node [model] | Fits, but those spots do not match the tree the plan wants |
| Generate 750k-1.2M `golden_v2` spots | **No** | About 100-330k for the money [model] |
| Reach 1.3-1.6% oracle error on the flat MLP | **No** | Needs about 7M spots by the scaling curve [model] |
| Reach about 1.5-2.2% via architecture + 330k spots | Plausible | Depends on the unproven architecture gain |
| Exact preflop anchors for several formats | Yes | CPU-light |
| Exact push/fold with ICM | Yes | No cloud needed |
| Parity with GTO Wizard on flop accuracy | **No** | Their data and compute are far beyond this budget |
| Multiway postflop breadth | **No** | Needs a research budget |

Things that stretch the money: adaptive stopping (about 25-40% fewer iterations on the 10-spot test), tight spot selection (mine the worst-error regions, on-policy flop-derived ranges), and the free Colab CPU hours.

---

## 5. What users will notice, and who

| User | Will notice | Will not notice |
|---|---|---|
| Recreational / improving player | nothing wrong; large improvement over rules of thumb | any 1-2% pot error |
| Strong regular studying common spots | rare disagreement with a commercial solver in close spots; no multiway coverage beyond a few flops; no ICM postflop | most frequency differences below 5 points |
| High-stakes pro / coach | the gap on exotic sizings, deep stacks, multiway, rake-specific lines, ICM postflop, exact node locking at scale | nothing: they will compare to GTO Wizard and see it |
| MTT grinder | push/fold and ICM are at parity; no PKO yet; flop in ICM spots not supported | n/a |
| Someone who wants to feel confident "it knows what it is doing" | the trust tier, the exact fallback and the error bars make the tool tell them when it is unsure | n/a |

The risk the owner named (GTO Wizard could have produced marginally better results and I would not know) is real **unless** the tool reports its own uncertainty. The `trust` field, the stratified validator and the planned decision-test benchmark are what turn that worry into a visible, honest label.

---

## 6. The metric, proposed

Three tests, all against exact solves (details in `SOLVER_PLAN.md`):
1. **Strategy test:** exploitability of Riverline's flop strategy inside the exact tree on 100 flops. Suggested pass: median at most 1% pot, worst at most 3%.
2. **Decision test:** on 1,000 random decision points, how often the top action matches the exact top action, and the average EV lost when it does not. Suggested pass: average loss under 0.3% pot.
3. **Teaching test:** every sentence template is checked against exact aggregates before shipping.
Thresholds are suggestions, not standards.

---

## 7. What to promise, and what not to

**Promise:**
- Free, offline, no account. Instant-feeling river, quick turn, fast Estimated flop with a visible trust label, exact fallback.
- Exact push/fold and ICM.
- Preflop anchors for the common formats, with a stated reference.
- A teacher that explains concepts at a strong-regular level and refuses to over-claim.

**Do not promise:**
- "GTO Wizard accuracy" on the flop.
- Multiway beyond the curated set.
- Raked, ICM-postflop, or PKO solves until a model exists for them.
- That model weights cannot be extracted.

---

## 8. What would change this picture

- **Good news:** if the architecture experiment cuts error by 2x and the lazy-refresh tolerance validates at 0.05-0.1, flop forecasts move to 0.3-1.1% pot and about 0.5-1 s, which is credible next to commercial tools for most users.
- **Bad news:** if stratified validation shows realistic ranges are far worse than recursive ones (the 100-spot smoke test on a different checkpoint suggested a gap: recursive 2.8%, realistic 7.1%, node-lock 8.4%; this is not a result about the owner's model, only a reason to run the real test), the effective accuracy on real spots is worse than 3.57%, and the on-policy range round becomes the first priority.
- **Decisive measurements, in order:** stratified validation of the current model; the flop best-response benchmark with a real model; the `golden_v2` datagen timing on the 5700X.

---

## 9. Research check (added 2026-12-12, after the owner asked whether this was too pessimistic)

Sources are listed at the end. Numbers are as published; I did not reproduce them.

**What the literature and the market leader report**

| Source | Method | Data | Flop result |
|---|---|---|---|
| DeepStack (2017) | Value networks + depth-limited re-solving (Riverline's method) | turn 10M, flop 1M examples | turn validation Huber 0.026, flop 0.034 |
| Supremus (Zarick, Pellegrino, Brown, Banister, 2020) | Same method, more data, bigger nets, DCFR+ with 4,000 iterations per training subgame | river 50M, turn 20M, flop 5M examples | turn Huber 0.010, flop 0.011 (about 2.6-3x lower than DeepStack); flop-solve exploitability 3 mbb/g; beat Slumbot by 176 mbb/g |
| Kovarik et al., "Value Functions for Depth-Limited Solving" (2019) | Theory + experiments | small games | "exploitability is roughly linearly dependent on the value network's quality" |
| GTO Wizard AI (blog, updated April 2025) | "predictive neural networks" for future streets plus lookahead; rivers solved exactly | not published | average flop Nash distance 0.12% pot (most spots 0.06-0.18%), down from 0.21% in 2023; 0.11% in 1 second on 2 cores and 8 GB RAM, versus PioSolver 0.23% after 81 minutes on 16 cores and 128 GB |

**What this changes**

1. **The approach is not a toy.** Neural depth-limited solving is how the market leader produces its custom solves, and it beats a classic exact solver on speed at equal or better accuracy. The Supremus paper is even hosted on GTO Wizard's blog. Riverline is building the same kind of engine, not a lesser kind.
2. **My linear error model is confirmed in shape** (Kovarik et al.), but the conversion factor from Riverline's metric (range-weighted MAE in % pot) to flop exploitability is not published anywhere, so my 0.3-1.0x band is still a guess. The research does not show it was pessimistic; it does not show it was right either. Plan step 3 measures it.
3. **The gap is data and engineering, not a ceiling.** Supremus used about 20M turn and 5M flop training situations, each solved to 4,000 iterations. Riverline has 105k turn spots at 200 iterations. That is roughly 200 times less data, which explains most of the error difference without any fundamental limit.
4. **I under-counted free compute.** The $30-40 rental is not the only data source. The owner's 5700X at 0.77 spots/s [owner] produces about 66,000 `golden_v1` spots per day if left running, about 2M per month, for the cost of electricity (roughly 100 W). A 3-sizing tree at 2.5-4x the cost still gives 0.5-0.8M spots per month.

**Revised forecast with free desktop compute [model, same caveats as section 2.3]:**

| Time running the desktop | `golden_v1` spots | Flat MLP oracle error | With a 1.3-2x architecture gain |
|---|---|---|---|
| Today | 105k | 3.6% [owner] | 1.8-2.7% |
| 1 month | about 2M | about 1.9% | 0.9-1.4% |
| 3 months | about 6M | about 1.5% | 0.8-1.2% |
| Supremus scale (20M) | 20M | about 1.2% | 0.6-0.9% |

The flop exploitability that follows from these depends on the unmeasured conversion factor. At the optimistic end of the band it is in commercial territory (around 0.2-0.4% pot); at the pessimistic end it is about 1%.

**What stays true from the earlier sections**
- The flop is unmeasured until plan step 3; every forecast above is a forecast.
- The first $30-40 alone does not reach commercial accuracy.
- Multiway, raked, ICM-postflop and PKO coverage are real gaps (and partly gaps at commercial tools too; GTO Wizard's benchmark pages do not mention multiway, rake or ICM).
- A local model can be extracted by a determined user; a cloud product does not have that problem.

**Sources**
- GTO Wizard AI Benchmarks: https://blog.gtowizard.com/gto-wizard-ai-benchmarks/
- GTO Wizard Accuracy & Benchmarks: https://help.gtowizard.com/accuracy-and-benchmarks/
- Zarick et al., Unlocking the Potential of Deep Counterfactual Value Networks: https://arxiv.org/abs/2007.10442 (copy on GTO Wizard's blog: https://blog.gtowizard.com/content/2007-10442.pdf)
- Moravcik et al., DeepStack: https://arxiv.org/abs/1701.01724
- Kovarik et al., Value Functions for Depth-Limited Solving in Zero-Sum Imperfect-Information Games: https://arxiv.org/abs/1906.06412
- Analysis and Optimization of Deep Counterfactual Value Networks (DeepStack reimplementation): https://arxiv.org/abs/1807.00900
