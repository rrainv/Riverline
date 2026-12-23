# Wave 2 — AWS Spot `golden_v2` Datagen Runbook

> **Goal:** Generate `~300k–400k` clean post-`F5` (`solver_version=2`) `golden_v2` turn spots (`SPR 0.3–25`, `pot 4–120`, `--rake cash`, `--iters 150 --target-expl 0.35`) for `~$30–$80`, sync every 5,000-spot shard to S3 automatically, and train `DeepSets W=192, r=3` teacher + `flat_1536x6` (`m8+`) student on your free **742 Colab CUs**.

---

## Step 0: One-Time AWS Safety Setup (~5 min in AWS Console)

1. **Billing Alarm ($100 hard alert):**
   - AWS Console → **Billing and Cost Management → Budgets → Create budget** → Zero-spend / Cost budget → `$100` monthly with email alerts at `50%` and `80%`.
2. **S3 Bucket (same region as EC2, e.g. `us-east-1` or `us-east-2`):**
   - **S3 → Create bucket** → Name: `riverline-datagen-<yourname>` (Block all public access ON).
3. **EC2 Instance Profile (zero static keys on VMs!):**
   - **IAM → Roles → Create role** → Trusted entity: **AWS service → EC2**.
   - Attach inline policy allowing `s3:ListBucket`, `s3:GetObject`, `s3:PutObject` ONLY on `arn:aws:s3:::riverline-datagen-<yourname>` and `arn:aws:s3:::riverline-datagen-<yourname>/*`.
   - Name it `riverline-datagen-spot-role`.

---

## Step 1: 20-Minute Bake-Off (~$2–$3 total) — `c7g.16xlarge` vs `c7a.16xlarge`

Launch **two** EC2 Spot instances simultaneously (Ubuntu 24.04 LTS, **64 vCPUs**, `30 GB` gp3 EBS, IAM Role = `riverline-datagen-spot-role`, **Instance interruption behavior = Terminate**):

- **Box A (ARM64 Graviton3):** `c7g.16xlarge` (select **Ubuntu 24.04 ARM64** AMI). Paste in **Advanced details → User data**:
  ```bash
  #!/usr/bin/env bash
  export MODE=bakeoff S3_BUCKET=riverline-datagen-<yourname> NODE_ID=c7g-bakeoff SEED_OFFSET=500000
  curl -fsSL https://raw.githubusercontent.com/rrainv/Riverline/main/tools/aws_spot_worker.sh | bash
  ```
- **Box B (x86_64 AMD EPYC Genoa):** `c7a.16xlarge` (select **Ubuntu 24.04 x86_64** AMI). Paste in **Advanced details → User data**:
  ```bash
  #!/usr/bin/env bash
  export MODE=bakeoff S3_BUCKET=riverline-datagen-<yourname> NODE_ID=c7a-bakeoff SEED_OFFSET=510000
  curl -fsSL https://raw.githubusercontent.com/rrainv/Riverline/main/tools/aws_spot_worker.sh | bash
  ```

Both boxes compile with `-C target-cpu=native`, solve **2,000 `golden_v2` spots**, upload `bakeoff.rtsd` + `worker.log` to S3, and **auto-shutdown** (`$0` idle waste).

**Pick the winner by `spots per dollar`:**
```text
spots_per_dollar = (2000 / elapsed_seconds * 3600) / spot_price_per_hour
```

---

## Step 2: 48-Hour `golden_v2` Production Burst (4 Spot Boxes = `400k` Spots)

Launch **4 Spot instances** of the winning type (`c7g.16xlarge` or `c7a.16xlarge`) with **disjoint seed offsets** (all strictly `< 9,000,000`, because `9,000,000` is reserved for your permanent `turn_val_v2_400it.rtsd` validation set!):

**Seeds already used (do not reuse):**

| Run | `NODE_ID` | `SEED_OFFSET` | `SPOTS` | Seed range |
|---|---|---|---|---|
| Burst 1 (2026-12-19) | `c7g-node1` | `1000000` | `125000` | `1,000,000 .. 1,124,999` |
| Burst 1 (2026-12-19) | `c7g-node2` | `1500000` | `125000` | `1,500,000 .. 1,624,999` |
| Local v2 train | (5700X) | `2000000` | `25000` | `2,000,000 .. 2,024,999` |
| Validation | (5700X) | `9000000` | `2000` | `9,000,000 .. 9,001,999` |
| Local benchmarks only (not training data) | (Ryzen) | `7000000`, `7100000` | small | `7,000,000 .. 7,199,999` reserved |

**Next free offsets (round 2, 2026-12-20 plan):** the bakeoff of the new code uses `3000000` (2,000 spots). Round 2 nodes start at `3100000`, `3600000`, `4100000`, `4600000` (up to 499,999 spots each); the first 52,000 of the first three were used on 2026-12-23 as labels of the recorded flop questions, so a new run starts after them. Use `ITERS=150 TARGET_EXPL=0.35` as in burst 1, plus `SAMPLER=v3` (the worker's default now) and the default 1,000-spot shards. Burst 1 was sampler v2; keep the sampler version with each dataset (it is in the shard header and manifest). Resuming a sampler v2 run on the current code needs `SAMPLER=v2`: datagen refuses to overwrite shards made with another sampler.

**Other modes (2026-12-23).** `MODE=ladder LADDER_ARGS="--iters 800"` solves the preflop tables (use a new `NODE_ID` after a solver change, or finished trees come from the old run's cache). `SPOTS_OBJECT=<object in the bucket> FIRST_SPOT=<n> SPOTS=<count> DATAGEN_ARGS=--active-union` solves recorded flop questions (`src-tauri/examples/leaf_questions.rs`, gzip) instead of made-up ones; the seed offset is then only a label. `MODE=gate GATE_OBJECT=<.tgz in the bucket>` scores flop strategies (`<network>/student_flop<n>.txt`) into `gate.txt`. `MAX_HOURS` switches the machine off whatever happens.

**User data template (change `NODE_ID` and `SEED_OFFSET` per box):**
```bash
#!/usr/bin/env bash
export MODE=burst S3_BUCKET=riverline-datagen-<yourname> NODE_ID=node1 SEED_OFFSET=1000000 SPOTS=100000
curl -fsSL https://raw.githubusercontent.com/rrainv/Riverline/main/tools/aws_spot_worker.sh | bash
```

- Every finished 5,000-spot shard (`~105 MB`) syncs to `s3://<bucket>/golden_v2/nodeN/` every 60s AND immediately if AWS issues a 2-minute Spot interruption notice.
- If a box gets reclaimed, re-launching with the same `NODE_ID` + `SEED_OFFSET` automatically pulls finished shards from S3 and resumes where it left off!
- Each box **auto-shuts down** the second its 100,000 spots finish.

---

## Step 3: Train Final Teacher + Student on Free Colab CUs (~100–150 CUs)

1. Sync `s3://<bucket>/golden_v2/` + your Desktop PC's `turn_val_v2_400it.rtsd` into Google Drive (`/MyDrive/Riverline/data_v2/`). *(Never mix old pre-`F5` `golden_v1` shards into `data_v2/`!)*
2. Train **`DeepSets W=192, r=3`** teacher on Colab A100/L4 with `--loss-norm pot_plus_stack --bf16 --ema 0.999` (uses `turn_val_v2_400it.rtsd`).
3. Distill into **`flat_1536x6`** (`--synthetic-ratio 8 --loss-norm pot_plus_stack --bf16`).
4. Export `keep_edges` INT8 ONNX + single-frame OOD re-calibration → pack `RLM2` (`abstraction: "golden_v2"`).
5. Run Rust `bench_flop_ort --abstraction golden_v2` against `golden_flop` ship gate (**target: median ≤ 1.0% pot, worst ≤ 3.0% pot**).
