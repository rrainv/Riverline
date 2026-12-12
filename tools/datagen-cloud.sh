#!/usr/bin/env bash
# Runs the turn datagen on a rented Linux node in resumable 5,000-spot shards.
#
#   tools/datagen-cloud.sh <out_prefix> <spots> <seed_offset> [abstraction] [iters] [extra datagen flags...]
#
# Example (node 3 of 8, 125k spots each, disjoint seed ranges; validation lives at 9,000,000):
#   tools/datagen-cloud.sh data/node3 125000 3000000 golden_v1 200 --target-expl 0.7
#
# - Builds with -C target-cpu=native (this binary must run only on the machine that built it).
# - Re-running the same command resumes: finished shards (`<prefix>.partNNNNN.rtsd`) are skipped.
# - Copy shards off the node as they appear; rented disks vanish with the instance.
# - Keep every secret off rented nodes: the datagen needs no keys, accounts or model files.
# Not run on Linux yet: the Windows build and the shard/resume logic are tested.
set -euo pipefail
[ "$#" -ge 3 ] || { sed -n 2,12p "$0"; exit 1; }
out="$1"; spots="$2"; seed="$3"; abs="${4:-golden_v1}"; iters="${5:-200}"
extra=("${@:6}")
export RUSTFLAGS="${RUSTFLAGS:-} -C target-cpu=native"
cargo build --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen
exec crates/riverline-solver/target/release/examples/datagen \
  --out "${out}.rtsd" --spots "$spots" --seed-offset "$seed" \
  --abstraction "$abs" --iters "$iters" --shard-size 5000 --threads "$(nproc)" "${extra[@]}"
