#!/usr/bin/env python3
"""
Wave 1A Distillation Learning Curve (Q1 from docs/archive/solver/SOLVER_SECOND_OPINION_V2.md).

Separates data-bound vs architecture-bound distillation error by sweeping synthetic
row multipliers (1x, 3x, 6x, 12x) across three student architectures:
  - flat 768x4  (~8.8M MACs/row — 4x faster than 1536x6)
  - flat 1536x6 (~36.6M MACs/row — current baseline)
  - compact DeepSets W=64, 1 round (~43M MACs/row — card-aware accuracy arm)

Usage on Colab A100 (~15 CUs total):
  python tools/run_distill_curve.py \
    --teacher /content/drive/MyDrive/Riverline/models/B_deepsets_w128.pt \
    --train /content/local_data/turn_train_s*.rtsd \
    --val /content/local_data/turn_val_400it.rtsd \
    --out-dir /content/drive/MyDrive/Riverline/models/distill_curve
"""

from __future__ import annotations

import argparse
import glob
import json
import subprocess
import sys
from pathlib import Path


CONFIGS = [
    ("flat_768x4", ["--arch", "flat", "--width", "768", "--blocks", "4"]),
    ("flat_1536x6", ["--arch", "flat", "--width", "1536", "--blocks", "6"]),
    ("ds_w64_r1", ["--arch", "deepsets", "--ds-width", "64", "--ds-rounds", "1"]),
]


def main() -> int:
    ap = argparse.ArgumentParser(description="Run distillation learning curve across student sizes and synthetic multipliers")
    ap.add_argument("--teacher", required=True, help="Path to trained DeepSets teacher .pt")
    ap.add_argument("--train", nargs="+", required=True, help="Training .rtsd shards/globs")
    ap.add_argument("--val", nargs="+", required=True, help="Validation .rtsd shard")
    ap.add_argument("--mults", type=int, nargs="+", default=[1, 3, 6, 12], help="Synthetic rows per real row")
    ap.add_argument("--only", choices=("all", "flat_768x4", "flat_1536x6", "ds_w64_r1"), default="all",
                    help="Run only one student family (use 3 parallel Colab tabs to finish 3x faster)")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch-size", type=int, default=256)
    ap.add_argument(
        "--loss-norm",
        choices=("pot", "pot_plus_stack"),
        default="pot",
        help="Loss normalization passed through to distill_turn_student.py",
    )
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    train_paths = sorted(p for pat in args.train for p in (glob.glob(pat) or [pat]))
    val_paths = sorted(p for pat in args.val for p in (glob.glob(pat) or [pat]))

    rows = []
    selected = [c for c in CONFIGS if args.only == "all" or c[0] == args.only]
    for name, arch_flags in selected:
        for mult in args.mults:
            run_name = f"{name}_m{mult}"
            out_pt = out_dir / f"{run_name}.pt"
            meta_path = out_pt.with_suffix(".meta.json")
            if meta_path.exists() and out_pt.exists():
                print(f"\n=== [{run_name}] already complete, skipping ===")
            else:
                cmd = [
                    sys.executable,
                    str(Path(__file__).with_name("distill_turn_student.py")),
                    "--teacher", args.teacher,
                    "--train", *train_paths,
                    "--val", *val_paths,
                    "--synthetic-ratio", str(mult),
                    "--loss-norm", args.loss_norm,
                    "--epochs", str(args.epochs),
                    "--batch-size", str(args.batch_size),
                    "--bf16",
                    *arch_flags,
                    "--out", str(out_pt),
                ]
                print(f"\n=== [{run_name}] {' '.join(cmd)} ===")
                res = subprocess.run(cmd)
                if res.returncode != 0:
                    print(f"[warn] {run_name} exited with {res.returncode}")
                    continue
            if meta_path.exists():
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                bm = meta.get("best_metrics") or meta.get("metrics") or {}
                svt = bm.get("val_student_vs_teacher_wmae_pct")
                if svt is None:
                    svt = meta.get("val_student_vs_teacher_wmae_pct")
                rows.append({
                    "run": run_name,
                    "arch": name,
                    "mult": mult,
                    "params": meta.get("params") or 0,
                    "val_wmae": bm.get("val_range_weighted_mae_pct_pot") or 0.0,
                    "val_student_vs_teacher_wmae_pct": svt,
                    "worst10": bm.get("val_worst_decile_mae_pct_pot") or 0.0,
                    "r2": bm.get("val_range_ev_r2") or 0.0,
                })

    print("\n## Distillation Learning Curve Results")
    print("| Run | Params | Synth Mult | Val wMAE (% pot) | vs Teacher (% pot) | Worst 10% | R² |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for r in rows:
        svt_str = f"{r['val_student_vs_teacher_wmae_pct']:.3f}%" if r["val_student_vs_teacher_wmae_pct"] is not None else "n/a"
        print(
            f"| {r['run']} | {r['params']:,} | {r['mult']}x | "
            f"{r['val_wmae']:.3f}% | {svt_str} | {r['worst10']:.2f}% | {r['r2']:.4f} |"
        )
    summary_path = out_dir / "curve_summary.json"
    summary_path.write_text(json.dumps(rows, indent=2), encoding="utf-8")
    print(f"\nSaved summary -> {summary_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
