# Solver compute spend plan (2026-12-12)

How to turn about 585 Colab compute units plus a modest cash budget into training data and models, cheapest first. Companion to `SOLVER_PLAN.md`.

Tags: **[owner]** your measurement, **[measured]** run in this project, **[web]** a price found online on 2026-12-12 (sources at the end; prices move, check before buying), **[model]** arithmetic from those numbers.

## 1. The unit that matters: cost per million training spots

One `golden_v1` turn spot at 200 iterations takes about 18 thread-seconds on your 5700X (0.77 spots/s on 14 threads [owner]). So **1M spots is about 5,050 "5700X thread-hours"**. Every option below is converted to that unit. Adaptive stopping (`--target-expl 0.7`) cuts it by roughly a quarter to a third (10-spot test: 150 mean iterations against a 400 cap [measured]). A richer 3-size tree (`golden_v2`) costs about 2.5-4x more per spot [model; `rich_v1` measured 2.0x for two sizes].

| Option | Price | Rough cost per 1M `golden_v1` spots | Catch |
|---|---|---|---|
| Google Cloud free trial | $300 credit, 90 days, new accounts [web] | $0 | Trial accounts cannot raise quotas [web], so only a small number of vCPUs at once; must be left running for weeks; usually needs a card for verification |
| Azure for Students | $100 credit, no card, via GitHub Student Pack [web] | $0 | Student subscriptions have low per-region core limits [judgement; verify]; spot availability on student subscriptions unverified |
| Oracle Cloud Always Free | 2-4 Arm cores free indefinitely (Oracle docs say 4; reports say halved to 2 in June 2026) [web] | $0 | Small; "out of capacity" in popular regions is common |
| Hetzner server auction, 8-core Ryzen | about €46-60 per month [web] | about €20-30 [model] | Monthly; about 2-2.3M spots per month from one box; not hourly |
| AWS spot, Graviton `c7g.16xlarge` (64 cores) | about $0.50-0.64/hour [web] | about $30-45 [model, Graviton per-core speed unmeasured] | Spot can be reclaimed (the resumable shards handle this); needs an AWS account |
| AWS spot, AMD `c7a.16xlarge` (64 cores) | about $0.86-1.03/hour [web] | about $35-45 [model] | Same |
| Vast.ai CPU | host-set, no reliable CPU-only price found [web] | unknown | Reliability varies by host |
| DigitalOcean student credit | **ended August 2026** [web] | n/a | Older guides still list it |
| Colab CPU runtime | 0.08 CU/hour for 2 cores [web] | about 100 CU (cheap per thread) | Only 2 cores and session limits: 1M spots would take months of sessions. Not practical |

The student deals worth claiming are **Google Cloud's trial** and **Azure for Students**, both effectively free compute. DigitalOcean's student credit no longer exists.

## 2. What the Colab units are for

Training, not data. Rates fluctuate: third-party tables list A100 40GB at about 5.4 CU/hour and L4 at about 1.7 CU/hour [web]. Your own 105k-spot 1536x6 run cost about 0.9 CU for 5.5 minutes [owner].

| Job | Rough cost |
|---|---|
| Architecture A/B on the 105k shards (notebook cells 4-5) | about 5-15 CU |
| Distil a DeepSets teacher into the flat student, 105k spots | about 5-10 CU |
| Full cycle (train, distil, export) at 1M spots | about 50-150 CU |

585 CU covers several full cycles. **Do not spend CUs on datagen.**

## 3. The plan, in order

**Phase 0: prove the approach ($0, about 15 CU, this week)**
1. Push `feat/solver-audit-fixes` so Colab can clone it (the notebook clones by branch).
2. Run notebook cells 4-5: flat model with the corrected projection (A) against the DeepSets teacher (B) on your existing 105k shards, then the stratified validation.
3. Decide: if B's error is at least 1.3x lower, run cell 6 (distil into the fast flat student). Otherwise keep the flat model.
   This decides whether every future spot is worth more (DeepSets) or not, before any money is spent.

**Phase 1: free compute ($0, start in parallel with Phase 0)**
1. Claim the Google Cloud trial and Azure for Students. Check the real vCPU quota each gives.
2. First job everywhere: a fresh validation set (2,000 spots, 400 iterations, seed 9,000,000) in the final data schema, so every later model is judged on the same yardstick.
3. Then run `tools/datagen-cloud.sh` on each machine with disjoint seed ranges (for example GCP 1,000,000+, Azure 2,000,000+, Oracle 3,000,000+). Shards resume after any interruption.

**Phase 2: the paid workhorse (about €50-60 per month)**
- One Hetzner auction 8-core Ryzen box running `datagen-cloud.sh` continuously: about 2-2.3M `golden_v1` spots or about 0.6-0.9M `golden_v2` spots per month [model]. That is the best price per spot found, and it is a fixed monthly cost.
- Copy shards to Google Drive as they finish (they are 21 KB per spot, so 1M spots is about 21 GB).

**Phase 3: optional burst**
- If you want a dataset in days, not weeks: AWS spot `c7g.16xlarge` at about $0.50-0.64/hour gives roughly 1M `golden_v1` spots per day [model]. Use it only after Phase 0 picks the architecture.

## 4. The data schema to lock before Phase 1

Once spots are generated, they cannot be changed. These choices are now flags:

| Choice | Recommendation | Why |
|---|---|---|
| Bet tree | `golden_v2` (33/75/125% + all-in) for the main dataset | Your requirement is that every setting works; one 66% size cannot represent small bets or overbets. Costs 2.5-4x per spot |
| Rake | `--rake cash` | Lets one model serve rake-free (25% of spots) and raked games; the trainer's projection is now exact for both |
| SPR / pot range | `--spr-min 0.3 --spr-max 25 --pot-max 120` | Covers deep-stack and 3-bet-pot turns that the current 0.35-10 / 4-40 bb box flags as out of distribution |
| Adaptive stop | `--target-expl 0.7` | About 25-35% cheaper with label noise still below model error |
| Iterations cap | `--iters 300` with adaptive stop | Hard spots get more iterations; easy ones stop early |

Validation set: same flags, `--iters 400`, `--target-expl 0` (full accuracy), seed offset 9,000,000.

## 5. What this buys [model, forecasts]

| By | Spots (golden_v1 equivalent) | Forecast turn error, flat | With a DeepSets teacher, distilled |
|---|---|---|---|
| Phase 0 | 105k (existing) | 3.6% [owner] | 1.8-2.7% if the A/B shows the expected gain |
| Phase 1 + 1 month of Phase 2 | about 3-4M | about 1.6-1.8% | about 0.8-1.4% |
| 3 months of Phase 2 | about 7-8M | about 1.4% | about 0.7-1.1% |

GTO Wizard's own pre-solved library targets about 0.3-0.4% pot for common spots and allows about 0.8% for rarer ones [web]. A flop accuracy under about 1% pot is in the range a commercial library accepts for less common spots, which fits "beat and teach most players". These are forecasts until `SOLVER_PLAN.md` step 3 measures a real model on flops.

## 6. What changed in the code for this plan (this session)

- `datagen.rs --rake cash`: rake drawn from its own random stream, so rake-free output stays byte-identical [measured, 12 spots] and boards/ranges are identical across rake modes [measured]. Raked labels sum exactly to 1 minus the rake taken [measured].
- Trainer: the zero-sum projection now targets "pot minus expected rake" with a bounded rake head (zero when rake is off). Verified to 1e-7 on raked labels for both architectures [measured].
- Trainer: `--arch deepsets`, a card-aware model with about 85-325k parameters (the flat model has 36.6M). It runs 12-30x slower at inference (57-161 ms per 49-row batch on ONNX Runtime [measured]), so it is a teacher, not the shipped model.
- `tools/distill_turn_student.py`: teacher labels synthetic inputs on the GPU; the fast flat student trains on real plus synthetic rows and gets its own OOD detector.
- Rust: raked flop solves are allowed only with a model trained on rake (manifest `rakeFree: false`) and within its trained rake range.
- Notebook: cells for the A/B, stratified validation, distillation and an authenticated `RLM2` pack (the old pack cell passed a `--key-hex` flag the script never had).
- Tried and reverted: a cheaper showdown bucket loop in the solver. No measurable speedup (84 s vs 91 s for 40 spots, within noise), so the code stays byte-identical.

## Sources
- GitHub Student Pack status: https://studentdevguide.dev/github-student-developer-pack-benefits/ , https://aistudentdiscount.com/digitalocean-github-student-developer-pack-credits/ , https://codeharbor.tech/blog/digitalocean-github-student-pack-credits-expire-july-2026-migration-checklist
- Google Cloud free trial: https://docs.cloud.google.com/free , https://cloud.google.com/free
- Oracle Always Free: https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm , https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/
- Hetzner auction: https://ployz.dev/blog/hetzner-server-auction , https://bex.co/blog/2026/09/17/hetzner-server-auction-dedicated-vs-cloud-fleet-nodes , https://gauravtiwari.org/cheap-dedicated-hosting-server/
- AWS spot: https://www.doit.com/compute/spot/us-east-1/c7a.16xlarge , https://instances.vantage.sh/aws/ec2/c7g.16xlarge , https://calculator.holori.com/aws/ec2/c8g.16xlarge
- Vast.ai: https://markaicode.com/pricing/vast-ai-pricing/
- Colab units: https://mccormickml.com/2024/04/23/colab-gpus-features-and-pricing/ , https://flaviocopes.com/google-colab.md
- GTO Wizard accuracy targets: https://blog.gtowizard.com/all-you-need-to-know-about-our-solutions/ , https://blog.gtowizard.com/gto-wizard-ai-benchmarks/
