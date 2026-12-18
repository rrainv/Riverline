#!/usr/bin/env python3
"""
Builds and scores INT8 versions of an already exported turn model, one variant at a time, using
little memory (no PyTorch, one inference session open at a time). Keeps the best variant as
`<stem>_int8.onnx` and records the choice in the model manifest.

  python tools/quantize_turn_onnx.py --onnx models/C_student_1536x6.onnx \
      --shard data/turn_val_400it.rtsd --n 200 --manifest models/C_student_1536x6.manifest.json

If no variant is within 0.25% pot of FP32 it says so; ship the FP32 model then.
"""
from __future__ import annotations

import argparse
import gc
import glob
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from int8_quantize import VARIANT_NAMES, make_int8_variant
from validate_turn_model import C0, C1, N, PERM_COMBO, features, load, stabilizer


def load_val_records(shard_paths: list[str], max_spots: int | None):
    """Loads up to `max_spots` records across one or more held-out .rtsd shards."""
    chunks = []
    remaining = max_spots if (max_spots is not None and max_spots > 0) else None
    for path in shard_paths:
        if remaining is not None and remaining <= 0:
            break
        recs, _, _ = load(path, remaining)
        if len(recs) > 0:
            chunks.append(recs)
            if remaining is not None:
                remaining -= len(recs)
    if not chunks:
        raise ValueError(f"No validation records loaded from: {shard_paths}")
    return chunks[0] if len(chunks) == 1 else np.concatenate(chunks)


def score(model_path: Path, recs, threads: int) -> tuple[float, np.ndarray | None]:
    """Range-weighted MAE (% pot) over `recs`, one stabilizer permutation per spot,
    plus single-frame OOD outputs if the ONNX model has a second output."""
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.enable_cpu_mem_arena = False
    sess = ort.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])
    has_ood = len(sess.get_outputs()) >= 2
    ood_vals: list[float] = []
    total = 0.0
    for r in recs:
        p = stabilizer(r["board"].astype(int))[0]
        outs = sess.run(None, {"input": features(r, p)[None, :].astype(np.float32)})
        out = outs[0][0]
        if has_ood:
            ood_vals.append(float(outs[1][0]))
        po = out[:N][PERM_COMBO[p]]
        pi = out[N : 2 * N][PERM_COMBO[p]]
        ro, ri = r["oop_r"].astype(float), r["ip_r"].astype(float)
        eo, ei = np.abs(po - r["oop_y"]), np.abs(pi - r["ip_y"])
        total += 0.5 * ((eo * ro).sum() / ro.sum() + (ei * ri).sum() / ri.sum()) * 100.0
    del sess
    gc.collect()
    oods = np.asarray(ood_vals, dtype=np.float64) if has_ood else None
    return total / len(recs), oods


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", required=True, help="FP32 ONNX exported by export_turn_onnx.py")
    ap.add_argument("--shard", default=None, help="Held-out .rtsd shard (legacy alias for --val)")
    ap.add_argument("--val", nargs="+", default=None, help="Held-out .rtsd shard(s) or globs for scoring and INT8 OOD calibration")
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--variants", default=",".join(VARIANT_NAMES), help="Comma list, tried in order")
    ap.add_argument("--manifest", default=None, help="Model manifest JSON to update")
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--keep-all", action="store_true", help="Keep every variant file, not just the best")
    a = ap.parse_args()

    val_inputs = list(a.val) if a.val else ([a.shard] if a.shard else [])
    if not val_inputs:
        ap.error("one of --val or --shard is required")
    shard_paths = sorted(p for pat in val_inputs for p in (glob.glob(pat) or [pat]))

    fp32 = Path(a.onnx)
    recs = load_val_records(shard_paths, a.n)
    base, _ = score(fp32, recs, a.threads)
    print(f"{'fp32':14s} {base:7.3f}% pot  ({len(recs)} held-out spots)", flush=True)

    results: dict[str, tuple[float, Path, np.ndarray | None]] = {}
    for name in [v for v in a.variants.split(",") if v]:
        path = make_int8_variant(fp32, name)
        mae, oods = score(path, recs, a.threads)
        results[name] = (mae, path, oods)
        print(f"{name:14s} {mae:7.3f}% pot  (penalty {mae - base:+.3f})  {path.stat().st_size / 2**20:.1f} MB", flush=True)

    best = min(results, key=lambda k: results[k][0])
    best_mae, best_path, best_oods = results[best]
    penalty = best_mae - base
    final = fp32.with_name(f"{fp32.stem}_int8.onnx")
    best_path.replace(final)
    if not a.keep_all:
        for k, (_, p, _) in results.items():
            if k != best and p.exists():
                p.unlink()
    print(f"\nBest INT8 variant: {best}  penalty {penalty:+.3f}% pot  ->  {final}")
    if penalty > 0.25:
        print("WARNING: no INT8 variant is within 0.25% pot of FP32. Ship the FP32 model instead (PACK_FP32 = True).")
    if a.manifest:
        mp = Path(a.manifest)
        man = json.loads(mp.read_text(encoding="utf-8"))
        man["int8Variant"] = best
        man["int8PenaltyPct"] = round(penalty, 4)
        man["fp32ValWMaePct"] = round(base, 4)
        man["int8ValWMaePct"] = round(best_mae, 4)
        if best_oods is not None and len(best_oods) > 0:
            ood_p50 = float(np.percentile(best_oods, 50))
            ood_p95 = float(np.percentile(best_oods, 95))
            ood_p99 = float(np.percentile(best_oods, 99))
            man["oodThreshold"] = ood_p99
            print(
                f"Re-calibrated INT8 single-frame OOD threshold on {len(best_oods)} val spots: "
                f"p50={ood_p50:.3f} p95={ood_p95:.3f} p99={ood_p99:.3f}"
            )
        mp.write_text(json.dumps(man, indent=2), encoding="utf-8")
        print(f"Updated {mp}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
