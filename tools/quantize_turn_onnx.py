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
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from int8_quantize import VARIANT_NAMES, make_int8_variant
from validate_turn_model import C0, C1, N, PERM_COMBO, features, load, stabilizer


def score(model_path: Path, recs, threads: int) -> float:
    """Range-weighted MAE (% pot) over `recs`, one stabilizer permutation per spot."""
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.enable_cpu_mem_arena = False
    sess = ort.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])
    total = 0.0
    for r in recs:
        p = stabilizer(r["board"].astype(int))[0]
        out = sess.run(None, {"input": features(r, p)[None, :].astype(np.float32)})[0][0]
        po = out[:N][PERM_COMBO[p]]
        pi = out[N : 2 * N][PERM_COMBO[p]]
        ro, ri = r["oop_r"].astype(float), r["ip_r"].astype(float)
        eo, ei = np.abs(po - r["oop_y"]), np.abs(pi - r["ip_y"])
        total += 0.5 * ((eo * ro).sum() / ro.sum() + (ei * ri).sum() / ri.sum()) * 100.0
    del sess
    gc.collect()
    return total / len(recs)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", required=True, help="FP32 ONNX exported by export_turn_onnx.py")
    ap.add_argument("--shard", required=True, help="Held-out .rtsd shard")
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--variants", default=",".join(VARIANT_NAMES), help="Comma list, tried in order")
    ap.add_argument("--manifest", default=None, help="Model manifest JSON to update")
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--keep-all", action="store_true", help="Keep every variant file, not just the best")
    a = ap.parse_args()

    fp32 = Path(a.onnx)
    recs, _, _ = load(a.shard, a.n)
    base = score(fp32, recs, a.threads)
    print(f"{'fp32':14s} {base:7.3f}% pot  ({len(recs)} held-out spots)", flush=True)

    results: dict[str, tuple[float, Path]] = {}
    for name in [v for v in a.variants.split(",") if v]:
        path = make_int8_variant(fp32, name)
        mae = score(path, recs, a.threads)
        results[name] = (mae, path)
        print(f"{name:14s} {mae:7.3f}% pot  (penalty {mae - base:+.3f})  {path.stat().st_size / 2**20:.1f} MB", flush=True)

    best = min(results, key=lambda k: results[k][0])
    penalty = results[best][0] - base
    final = fp32.with_name(f"{fp32.stem}_int8.onnx")
    results[best][1].replace(final)
    if not a.keep_all:
        for k, (_, p) in results.items():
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
        mp.write_text(json.dumps(man, indent=2), encoding="utf-8")
        print(f"Updated {mp}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
