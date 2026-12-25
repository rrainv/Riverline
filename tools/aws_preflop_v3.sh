#!/usr/bin/env bash
# Auto-terminating AWS spot worker for Preflop v3:
#   1. Measures postflop pot realization on 2,000 random flops across 8 stories
#      (SRP, 3-bet, deep/shallow, and sb_bb_limp) using C4_split_1024x3_int8.onnx.
#   2. Refits crates/riverline-solver/src/pot_share.rs via tools/fit_pot_share.py --write.
#   3. Solves the full Preflop v3 ladder (2..9 players, limped pots, 3 formats, 10..200 bb).
#   4. Uploads all outputs to S3 and shuts down the EC2 instance automatically.
#
# Expected runtime on 1x c7g.16xlarge (64 vCPU ARM64): ~25-40 minutes (~$0.30-$0.50 spot).
# Usage (from AWS CloudShell or user-data):
#   BUCKET="riverline-datagen-..." S3_PREFIX="preflop_v3/run1" FLOPS=2000 bash tools/aws_preflop_v3.sh

set -euo pipefail

BUCKET="${BUCKET:?Set BUCKET to your S3 bucket name}"
S3_PREFIX="${S3_PREFIX:-preflop_v3/$(date -u +%Y%m%d-%H%M%S)}"
REPO_URL="${REPO_URL:-https://github.com/rrainv/Riverline.git}"
BRANCH="${BRANCH:-main}"
FLOPS="${FLOPS:-2000}"
ITERS="${ITERS:-800}"
THREADS="${THREADS:-$(nproc)}"
AUTO_SHUTDOWN="${AUTO_SHUTDOWN:-1}"

WORKDIR="${HOME}/riverline-preflop-v3"
LOG="${WORKDIR}/worker.log"
mkdir -p "${WORKDIR}"

cleanup() {
  local rc=$?
  echo "[aws_preflop_v3] Exiting with code ${rc}; uploading log to s3://${BUCKET}/${S3_PREFIX}/worker.log" | tee -a "${LOG}"
  aws s3 cp "${LOG}" "s3://${BUCKET}/${S3_PREFIX}/worker.log" || true
  if [[ "${AUTO_SHUTDOWN}" == "1" ]]; then
    echo "[aws_preflop_v3] Shutting down instance..." | tee -a "${LOG}"
    sudo shutdown -h now || true
  fi
}
trap cleanup EXIT

exec > >(tee -a "${LOG}") 2>&1

echo "[aws_preflop_v3] Starting: FLOPS=${FLOPS} ITERS=${ITERS} THREADS=${THREADS} S3=s3://${BUCKET}/${S3_PREFIX}"

if [[ ! -d "${WORKDIR}/repo" ]]; then
  git clone --depth 1 --branch "${BRANCH}" "${REPO_URL}" "${WORKDIR}/repo"
fi
cd "${WORKDIR}/repo"

# Ensure Rust + Python numpy + ONNX Runtime are installed
if ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  export PATH="${HOME}/.cargo/bin:${PATH}"
fi
python3 -c "import numpy" 2>/dev/null || pip3 install --user numpy

# Download Linux ORT shared library if not present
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

echo "[aws_preflop_v3] Step 1/3: Building realization_check & measuring ${FLOPS} flops..."
cargo build --release --manifest-path src-tauri/Cargo.toml --example realization_check
REALIZATION_OUT="tools/pot_share_measurements/flops${FLOPS}_seed2026.tsv"
src-tauri/target/release/examples/realization_check \
  --model src-tauri/resources/models/C4_split_1024x3_int8.onnx \
  --flops "${FLOPS}" \
  --seed 2026 \
  --threads "${THREADS}" \
  --out "${REALIZATION_OUT}"
aws s3 cp "${REALIZATION_OUT}" "s3://${BUCKET}/${S3_PREFIX}/flops${FLOPS}_seed2026.tsv"

echo "[aws_preflop_v3] Step 2/3: Refitting pot_share.rs..."
python3 tools/fit_pot_share.py --write
aws s3 cp crates/riverline-solver/src/pot_share.rs "s3://${BUCKET}/${S3_PREFIX}/pot_share.rs"

echo "[aws_preflop_v3] Step 3/3: Building & solving Preflop v3 ladder (2..9 players, allow_limp)..."
cargo build --release --manifest-path crates/riverline-solver/Cargo.toml --example preflop_ladder
LADDER_OUT="${WORKDIR}/preflop-ladder-v3.json"
crates/riverline-solver/target/release/examples/preflop_ladder \
  --out "${LADDER_OUT}" \
  --sizes 2,3,4,5,6,7,8,9 \
  --deep-sizes 2,3,4,5,6 \
  --allow-limp \
  --iters "${ITERS}" \
  --threads "${THREADS}" \
  --cache-dir "${WORKDIR}/ladder-cache"

gzip -c "${LADDER_OUT}" > "${LADDER_OUT}.gz"
aws s3 cp "${LADDER_OUT}.gz" "s3://${BUCKET}/${S3_PREFIX}/preflop-ladder-v3.json.gz"
echo "[aws_preflop_v3] Done! All artifacts uploaded to s3://${BUCKET}/${S3_PREFIX}/"
