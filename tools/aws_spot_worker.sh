#!/usr/bin/env bash
# Riverline Wave 2 AWS Spot Worker (Ubuntu 24.04, ARM64 c7g & x86_64 c7a)
#
# Usage (pass via EC2 User Data or SSH):
#   MODE=bakeoff S3_BUCKET=riverline-datagen-viktor NODE_ID=c7g-bakeoff SEED_OFFSET=500000 \
#     bash tools/aws_spot_worker.sh
#
#   MODE=burst   S3_BUCKET=riverline-datagen-viktor NODE_ID=node1       SEED_OFFSET=1000000 SPOTS=100000 \
#     bash tools/aws_spot_worker.sh
#
# Safety:
#   - Uses EC2 Instance Profile (no static AWS keys on disk).
#   - Syncs finished 1,000-spot shards to S3 every 60s. On a Spot 2-minute interruption notice it
#     touches a stop file: datagen finishes the spots in flight, saves each unfinished shard as a
#     `.partial` file, exits, and everything is synced; the next run resumes from the partials.
#   - Auto-shuts down the instance on completion (`AUTO_SHUTDOWN=1` by default) so $0 is wasted idle.
#   - Validation seeds live at 9,000,000; training seeds must stay strictly below 9,000,000.

set -euo pipefail
export HOME="${HOME:-/root}"

MODE="${MODE:-bakeoff}"
S3_BUCKET="${S3_BUCKET:?Set S3_BUCKET (e.g. riverline-datagen-viktor)}"
NODE_ID="${NODE_ID:-$(hostname)}"
SEED_OFFSET="${SEED_OFFSET:-1000000}"
SPOTS="${SPOTS:-100000}"
SHARD_SIZE="${SHARD_SIZE:-1000}"
# v3: suit-symmetric ranges, realistic stack depths, early stop for low SPR. v2 reproduces the 2026-12 burst.
SAMPLER="${SAMPLER:-v3}"
ITERS="${ITERS:-150}"
TARGET_EXPL="${TARGET_EXPL:-0.35}"
BRANCH="${BRANCH:-main}"
AUTO_SHUTDOWN="${AUTO_SHUTDOWN:-1}"
# Hard stop: the machine switches itself off after this long, whatever happened.
MAX_HOURS="${MAX_HOURS:-12}"
# Extra datagen flags, for example "--paired-flops".
DATAGEN_ARGS="${DATAGEN_ARGS:-}"
# Situations to solve (`leaf_questions`, gzip), an object in the bucket: this machine solves SPOTS of them from FIRST_SPOT on.
SPOTS_OBJECT="${SPOTS_OBJECT:-}"
FIRST_SPOT="${FIRST_SPOT:-0}"
# MODE=ladder solves the preflop tables instead (one tree per core).
LADDER_ARGS="${LADDER_ARGS:-}"
# MODE=gate scores flop strategies exactly. GATE_OBJECT is a .tgz of <network>/student_flop<n>.txt; the scores go to gate.txt.
GATE_OBJECT="${GATE_OBJECT:-}"

WORK_DIR="/opt/riverline"
DATA_DIR="/opt/riverline_data/${NODE_ID}"
LOG_FILE="${DATA_DIR}/worker.log"

mkdir -p "${DATA_DIR}"
exec > >(tee -a "${LOG_FILE}") 2>&1

if [ "${AUTO_SHUTDOWN}" = "1" ]; then sudo shutdown -h "+$((MAX_HOURS * 60))" || true; fi
echo "=== Riverline Wave 2 Spot Worker ==="
echo "Date:        $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "Mode:        ${MODE}"
echo "Node ID:     ${NODE_ID}"
echo "Arch:        $(uname -m) | CPUs: $(nproc)"
echo "S3 Bucket:   s3://${S3_BUCKET}/golden_v2/${NODE_ID}/"
echo "Seed Offset: ${SEED_OFFSET} | Spots: ${SPOTS} | Iters: ${ITERS} | TargetExpl: ${TARGET_EXPL} | Sampler: ${SAMPLER} | Shard: ${SHARD_SIZE}"

# 1. Install build toolchain & AWS CLI if missing
export DEBIAN_FRONTEND=noninteractive
if ! command -v gcc >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq build-essential git curl unzip pkg-config libssl-dev
fi

if ! command -v aws >/dev/null 2>&1; then
  ARCH="$(uname -m)"
  if [ "${ARCH}" = "aarch64" ]; then
    curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip" -o /tmp/awscliv2.zip
  else
    curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o /tmp/awscliv2.zip
  fi
  unzip -qo /tmp/awscliv2.zip -d /tmp
  sudo /tmp/aws/install --update
  rm -rf /tmp/aws /tmp/awscliv2.zip
fi

if ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable
fi
# shellcheck disable=SC1091
source "${HOME}/.cargo/env"

# 2. Clone / update Riverline repo and compile datagen with native CPU tuning
if [ ! -d "${WORK_DIR}/.git" ]; then
  sudo mkdir -p "${WORK_DIR}"
  sudo chown -R "$(id -u):$(id -g)" "${WORK_DIR}"
  git clone --depth 1 -b "${BRANCH}" https://github.com/rrainv/Riverline.git "${WORK_DIR}"
else
  git -C "${WORK_DIR}" fetch --depth 1 origin "${BRANCH}"
  git -C "${WORK_DIR}" checkout -f "origin/${BRANCH}"
fi

cd "${WORK_DIR}"
echo "Git commit: $(git rev-parse --short HEAD)"
export RUSTFLAGS="-C target-cpu=native"
cargo build --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen --example preflop_ladder --example golden_flop
BIN="${WORK_DIR}/crates/riverline-solver/target/release/examples/datagen"

# 3. Pull any already-completed shards from S3 so interrupted Spot runs resume seamlessly
aws s3 sync "s3://${S3_BUCKET}/golden_v2/${NODE_ID}/" "${DATA_DIR}/" --exclude "worker.log" --exclude "STOP" || true

STOP_FILE="${DATA_DIR}/STOP"
rm -f "${STOP_FILE}"

if [ -n "${SPOTS_OBJECT}" ]; then
  # Cut this machine's share out, so several can work on one file.
  aws s3 cp --quiet "s3://${S3_BUCKET}/${SPOTS_OBJECT}" - | gunzip | tail -c +"$((FIRST_SPOT * 2664 + 1))" | head -c "$((SPOTS * 2664))" > /opt/riverline_data/spots.bin || true
  test "$(stat -c %s /opt/riverline_data/spots.bin)" -eq "$((SPOTS * 2664))"
  DATAGEN_ARGS="${DATAGEN_ARGS} --spots-file /opt/riverline_data/spots.bin"
fi

# 4. Background S3 uploader + EC2 Spot 2-minute interruption watcher
sync_to_s3() {
  aws s3 sync "${DATA_DIR}/" "s3://${S3_BUCKET}/golden_v2/${NODE_ID}/" --exclude "*.tmp" --exclude "STOP" || true
}

(
  TICK=0
  while true; do
    sleep 5
    TICK=$((TICK + 1))
    # IMDSv2 Spot interruption check every 5s
    TOKEN="$(curl -s -m 2 -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60" || true)"
    if [ -n "${TOKEN}" ]; then
      HTTP_CODE="$(curl -s -m 2 -o /dev/null -w "%{http_code}" -H "X-aws-ec2-metadata-token: ${TOKEN}" "http://169.254.169.254/latest/meta-data/spot/instance-action" || true)"
      if [ "${HTTP_CODE}" = "200" ]; then
        echo "[SPOT WARNING] 2-minute interruption notice: asking datagen to stop and save partial shards..."
        touch "${STOP_FILE}"
        for _ in $(seq 1 20); do
          pgrep -f "examples/datagen" >/dev/null 2>&1 || break
          sleep 5
        done
        sync_to_s3
        exit 0
      fi
    fi
    # Periodic S3 sync every 60s
    if [ $((TICK % 12)) -eq 0 ]; then
      sync_to_s3
    fi
  done
) &
WATCHER_PID=$!

cleanup() {
  kill "${WATCHER_PID}" 2>/dev/null || true
  echo "=== Final S3 sync ==="
  sync_to_s3
  if [ "${AUTO_SHUTDOWN}" = "1" ]; then
    echo "=== Auto-shutting down instance to prevent idle billing ==="
    sudo shutdown -h now || true
  fi
}
trap cleanup EXIT

# 5. Execute datagen
T_START="$(date +%s)"
if [ "${MODE}" = "ladder" ]; then
  echo "=== Solving the preflop tables ==="
  # shellcheck disable=SC2086
  "${WORK_DIR}/crates/riverline-solver/target/release/examples/preflop_ladder" \
    --out "${DATA_DIR}/preflop-ladder-v2.json" --cache-dir "${DATA_DIR}/cache" --threads "$(nproc)" ${LADDER_ARGS}
elif [ "${MODE}" = "gate" ]; then
  echo "=== Scoring flop strategies ==="
  mkdir -p /opt/riverline_data/gate && cd /opt/riverline_data/gate
  aws s3 cp --quiet "s3://${S3_BUCKET}/${GATE_OBJECT}" - | tar xz
  export GOLDEN="${WORK_DIR}/crates/riverline-solver/target/release/examples/golden_flop" OUT="${DATA_DIR}/gate.txt"
  # shellcheck disable=SC2016
  ls -- */student_flop*.txt | xargs -P "$(($(nproc) / 8))" -I F bash -c '
    n="${1##*flop}"; echo "$1 $("${GOLDEN}" --flop "${n%.txt}" --iters 80 --threads 8 --skip-baselines \
      --abstraction golden_v2 --out-dir "/tmp/${1%%/*}" --lock-strategy "$1" 2>&1 | grep NEURAL)" >> "${OUT}"' _ F
elif [ "${MODE}" = "bakeoff" ]; then
  BAKE_SPOTS="${BAKE_SPOTS:-2000}"
  echo "=== Running BAKEOFF (${BAKE_SPOTS} golden_v2 spots) ==="
  "${BIN}" \
    --out "${DATA_DIR}/bakeoff.rtsd" \
    --spots "${BAKE_SPOTS}" \
    --iters "${ITERS}" \
    --target-expl "${TARGET_EXPL}" \
    --abstraction golden_v2 \
    --rake cash \
    --spr-min 0.1 --spr-max 25 \
    --pot-min 4 --pot-max 120 \
    --seed-offset "${SEED_OFFSET}" \
    --sampler "${SAMPLER}" \
    --stop-file "${STOP_FILE}" \
    --threads "$(nproc)"
else
  echo "=== Running BURST (${SPOTS} golden_v2 spots, shard=${SHARD_SIZE}) ${DATAGEN_ARGS} ==="
  # shellcheck disable=SC2086
  "${BIN}" \
    --out "${DATA_DIR}/turn_v2_${NODE_ID}.rtsd" \
    --spots "${SPOTS}" \
    --shard-size "${SHARD_SIZE}" \
    --iters "${ITERS}" \
    --target-expl "${TARGET_EXPL}" \
    --abstraction golden_v2 \
    --rake cash \
    --spr-min 0.1 --spr-max 25 \
    --pot-min 4 --pot-max 120 \
    --seed-offset "${SEED_OFFSET}" \
    --sampler "${SAMPLER}" \
    --stop-file "${STOP_FILE}" \
    ${DATAGEN_ARGS} \
    --threads "$(nproc)"
fi
T_END="$(date +%s)"
ELAPSED=$((T_END - T_START))
echo "=== DONE in ${ELAPSED}s ==="
