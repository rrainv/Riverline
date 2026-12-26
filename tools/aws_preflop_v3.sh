#!/usr/bin/env bash
# Auto-terminating AWS Spot worker for Preflop v3 (Ubuntu 24.04 x86_64 c7a.16xlarge recommended):
#   1. Measures postflop pot realization on 2,000 random flops across 8 stories
#      (SRP, 3-bet, deep/shallow, and sb_bb_limp) using C4_split_1024x3_int8.onnx
#      with 1 oracle per worker thread (ORT_INTRA_THREADS=1, RAYON_NUM_THREADS=1).
#   2. Refits crates/riverline-solver/src/pot_share.rs via tools/fit_pot_share.py --write.
#   3. Solves the full Preflop v3 ladder (2..6 and 8 players, 3 formats, 10..200 bb, no limps)
#      with periodic S3 cache sync and Spot 2-minute interruption handling.
#   4. Uploads all outputs + worker.log to S3 and terminates the EC2 instance automatically.
#
# Expected on 1x c7a.16xlarge: 8 players alone is ~45 min, the whole run one to two hours (~$1.5-2.5 spot).
# Limped trees are left out: 7 players and up do not finish, and a solved game almost never limps,
# so it cannot say how to answer real limpers.
#
# Recommended one-shot launch (AWS CloudShell) — guarantees auto-termination on shutdown:
#   aws ec2 run-instances \
#     --image-id resolve:ssm:/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
#     --instance-type c7a.16xlarge \
#     --instance-initiated-shutdown-behavior terminate \
#     --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
#     --iam-instance-profile Name=riverline-datagen-profile \
#     --user-data file://user-data.sh

set -euo pipefail
export HOME="${HOME:-/root}"
export PATH="${HOME}/.cargo/bin:${PATH}"

AUTO_SHUTDOWN="${AUTO_SHUTDOWN:-1}"
MAX_MINUTES="${MAX_MINUTES:-200}"
WORKDIR="${HOME}/riverline-preflop-v3"
LOG="${WORKDIR}/worker.log"
mkdir -p "${WORKDIR}"

# OS-level hard safety cap: shuts down even if bash hangs, OOMs, or trap never fires.
if [[ "${AUTO_SHUTDOWN}" == "1" ]]; then
  sudo shutdown -h "+${MAX_MINUTES}" "Hard safety cap (${MAX_MINUTES}m) reached" || true
fi

BUCKET="${BUCKET:-}"
S3_PREFIX="${S3_PREFIX:-preflop_v3/$(date -u +%Y%m%d-%H%M%S)}"
REPO_URL="${REPO_URL:-https://github.com/rrainv/Riverline.git}"
BRANCH="${BRANCH:-main}"
FLOPS="${FLOPS:-1000}"
ITERS="${ITERS:-800}"
THREADS="${THREADS:-$(nproc)}"
WATCHER_PID=""

s3_cp() {
  if [[ -n "${BUCKET}" ]] && command -v aws >/dev/null 2>&1; then
    aws s3 cp --cli-connect-timeout 15 --cli-read-timeout 30 "$@" || true
  fi
}

s3_sync() {
  if [[ -n "${BUCKET}" ]] && command -v aws >/dev/null 2>&1; then
    aws s3 sync --cli-connect-timeout 15 --cli-read-timeout 30 "$@" || true
  fi
}

cleanup() {
  local rc=$?
  set +e
  if [[ -n "${WATCHER_PID}" ]]; then
    kill "${WATCHER_PID}" 2>/dev/null || true
  fi
  echo "[aws_preflop_v3] Exiting with code ${rc}; flushing logs and syncing to S3..." | tee -a "${LOG}"
  sync
  sleep 1
  if [[ -d "${WORKDIR}/ladder-cache" ]]; then
    s3_sync "${WORKDIR}/ladder-cache" "s3://${BUCKET}/${S3_PREFIX}/cache/"
  fi
  # Keep what the earlier steps made even when a later one fails.
  if [[ -n "${REALIZATION_OUT:-}" && -s "${WORKDIR}/repo/${REALIZATION_OUT}" ]]; then
    s3_cp "${WORKDIR}/repo/${REALIZATION_OUT}" "s3://${BUCKET}/${S3_PREFIX}/$(basename "${REALIZATION_OUT}")"
  fi
  s3_cp "${LOG}" "s3://${BUCKET}/${S3_PREFIX}/worker.log"
  if [[ "${AUTO_SHUTDOWN}" == "1" ]]; then
    echo "[aws_preflop_v3] Shutting down instance..." | tee -a "${LOG}"
    sudo shutdown -h now || sudo poweroff -f || true
  fi
}
trap cleanup EXIT INT TERM

exec > >(tee -a "${LOG}") 2>&1

if [[ -z "${BUCKET}" ]]; then
  echo "[aws_preflop_v3] ERROR: BUCKET env var must be set."
  exit 2
fi

echo "[aws_preflop_v3] Starting: ARCH=$(uname -m) FLOPS=${FLOPS} ITERS=${ITERS} THREADS=${THREADS} S3=s3://${BUCKET}/${S3_PREFIX}"

# 1. Install Linux build deps (including Tauri GTK/WebKit headers for src-tauri example build), python3-numpy, AWS CLI, Rust
export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -qq
sudo apt-get install -y -qq \
  build-essential git curl unzip pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
  python3-numpy

if ! command -v aws >/dev/null 2>&1; then
  ARCH="$(uname -m)"
  if [[ "${ARCH}" == "aarch64" ]]; then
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
  export PATH="${HOME}/.cargo/bin:${PATH}"
fi

# 2. Clone / update repository
if [[ ! -d "${WORKDIR}/repo/.git" ]]; then
  git clone --depth 1 --branch "${BRANCH}" "${REPO_URL}" "${WORKDIR}/repo"
else
  git -C "${WORKDIR}/repo" fetch --depth 1 origin "${BRANCH}"
  git -C "${WORKDIR}/repo" checkout -f "origin/${BRANCH}"
fi
cd "${WORKDIR}/repo"
echo "[aws_preflop_v3] Commit: $(git rev-parse --short HEAD)"

# Satisfy tauri::generate_context!() checks for dist/ and Windows DLL placeholder on Linux
mkdir -p dist src-tauri/resources
touch src-tauri/resources/onnxruntime.dll

# 3. Download Linux ONNX Runtime 1.20.1 shared library
ORT_VER="1.20.1"
ARCH="$(uname -m)"
if [[ "${ARCH}" == "aarch64" ]]; then
  ORT_ARCH="aarch64"
else
  ORT_ARCH="x64"
fi
ORT_DIR="${WORKDIR}/ort-${ORT_VER}"
if [[ ! -f "${ORT_DIR}/lib/libonnxruntime.so" ]]; then
  mkdir -p "${ORT_DIR}"
  curl -fsSL "https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VER}/onnxruntime-linux-${ORT_ARCH}-${ORT_VER}.tgz" \
    | tar -xz --strip-components=1 -C "${ORT_DIR}"
fi
export ORT_DYLIB_PATH="${ORT_DIR}/lib/libonnxruntime.so"
export RUSTFLAGS="-C target-cpu=native"

# 4. Background S3 cache sync (every 5 min) + IMDSv2 Spot 2-minute interruption watcher
mkdir -p "${WORKDIR}/ladder-cache"
s3_sync "s3://${BUCKET}/${S3_PREFIX}/cache/" "${WORKDIR}/ladder-cache/"
(
  TICK=0
  while true; do
    sleep 10
    TICK=$((TICK + 1))
    TOKEN="$(curl -s -m 2 -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60" || true)"
    if [[ -n "${TOKEN}" ]]; then
      HTTP_CODE="$(curl -s -m 2 -o /dev/null -w "%{http_code}" -H "X-aws-ec2-metadata-token: ${TOKEN}" "http://169.254.169.254/latest/meta-data/spot/instance-action" || true)"
      if [[ "${HTTP_CODE}" == "200" ]]; then
        echo "[aws_preflop_v3] SPOT 2-minute interruption notice! Syncing cache to S3..."
        s3_sync "${WORKDIR}/ladder-cache" "s3://${BUCKET}/${S3_PREFIX}/cache/"
        s3_cp "${LOG}" "s3://${BUCKET}/${S3_PREFIX}/worker.log"
        exit 0
      fi
    fi
    if [[ $((TICK % 30)) -eq 0 ]]; then
      s3_sync "${WORKDIR}/ladder-cache" "s3://${BUCKET}/${S3_PREFIX}/cache/"
    fi
  done
) &
WATCHER_PID=$!

# 5. Step 1/3: Measure 2,000 flops across 8 stories (1 oracle per thread, zero mutex contention)
echo "[aws_preflop_v3] Step 1/3: Building realization_check & measuring ${FLOPS} flops..."
cargo build --release --manifest-path src-tauri/Cargo.toml --example realization_check
# Built now so that a broken build fails before the hour of measuring.
cargo build --release --manifest-path crates/riverline-solver/Cargo.toml --example preflop_ladder
REALIZATION_OUT="tools/pot_share_measurements/flops${FLOPS}_seed2026.tsv"
RAYON_NUM_THREADS=1 ORT_INTRA_THREADS=1 timeout --signal=TERM --kill-after=60 3600 \
  src-tauri/target/release/examples/realization_check \
    --model src-tauri/resources/models/C4_split_1024x3_int8.onnx \
    --flops "${FLOPS}" \
    --seed 2026 \
    --threads "${THREADS}" \
    --out "${REALIZATION_OUT}"
s3_cp "${REALIZATION_OUT}" "s3://${BUCKET}/${S3_PREFIX}/flops${FLOPS}_seed2026.tsv"

# 6. Step 2/3: Refit pot_share.rs
echo "[aws_preflop_v3] Step 2/3: Refitting pot_share.rs..."
python3 tools/fit_pot_share.py --write
s3_cp crates/riverline-solver/src/pot_share.rs "s3://${BUCKET}/${S3_PREFIX}/pot_share.rs"

# 7. Step 3/3: Build & solve Preflop v3 ladder (2..9 players, allow_limp)
echo "[aws_preflop_v3] Step 3/3: Solving the Preflop v3 ladder..."
LADDER_OUT="${WORKDIR}/preflop-ladder-v3.json"
timeout --signal=TERM --kill-after=60 5400 \
  crates/riverline-solver/target/release/examples/preflop_ladder \
    --out "${LADDER_OUT}" \
    --sizes 2,3,4,5,6,8 \
    --deep-sizes 2,3,4,5,6 \
    --iters "${ITERS}" \
    --threads "${THREADS}" \
    --cache-dir "${WORKDIR}/ladder-cache"

gzip -c "${LADDER_OUT}" > "${LADDER_OUT}.gz"
s3_cp "${LADDER_OUT}.gz" "s3://${BUCKET}/${S3_PREFIX}/preflop-ladder-v3.json.gz"
echo "[aws_preflop_v3] Done! All artifacts uploaded to s3://${BUCKET}/${S3_PREFIX}/"
