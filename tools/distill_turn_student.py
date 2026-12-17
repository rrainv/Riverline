#!/usr/bin/env python3
"""
Distils a slow, data-efficient turn *teacher* (e.g. `--arch deepsets`) into the fast flat MLP
*student* the desktop runs (about 5 ms per 49-row batch with ONNX Runtime INT8, versus 57-161 ms
for a DeepSets model of width 64-128 on the same laptop).

Why this helps: exact turn labels are the expensive part (CPU solves). Inputs are free. The
teacher labels unlimited synthetic inputs on the GPU, so the student sees many more training
examples than there are solved spots. The student cannot beat the teacher; the aim is to close
most of the gap between "flat MLP on N solved spots" and "teacher on N solved spots".

Synthetic inputs are built on the GPU from real shard records:
  - each player's range is taken from another record in the batch, masked by this board's blockers,
    sharpened or flattened (reach ** gamma) and partly dropped, then renormalised;
  - SPR is resampled log-uniformly within the training range (pot, board and rake are kept).
Real rows keep their exact solver labels; synthetic rows use the teacher's labels.

Usage (Colab GPU):
  python tools/distill_turn_student.py --teacher models/teacher_ds.pt \
      --train /content/local_data/*.rtsd --val /content/local_data/turn_val_400it.rtsd \
      --width 1536 --blocks 6 --epochs 30 --synthetic-ratio 3 --bf16 --out models/student.pt
"""
from __future__ import annotations

import argparse
import glob
import math
import os
import time
from pathlib import Path

import numpy as np
import torch
from torch.utils.data import DataLoader

from export_turn_onnx import load_checkpoint
from train_turn_mlp import (
    NUM_COMBOS,
    SCALAR_OFF,
    TurnShardDataset,
    build_model,
    compute_loss,
    evaluate_with_g_averaging,
    fit_ood_detector,
)


def synthesize(x, oop_r, ip_r, unb, spr_min: float, spr_max: float, gen: torch.Generator):
    """Builds one synthetic row per real row (same board, pot and rake; new ranges and SPR)."""
    B = x.shape[0]
    dev = x.device

    def new_range(src):
        perm = torch.randperm(B, generator=gen, device="cpu").to(dev)
        r = src[perm] * unb
        gamma = torch.empty(B, 1, device=dev).uniform_(0.5, 2.0, generator=None)
        r = r.clamp_min(0.0) ** gamma
        drop = torch.rand(B, NUM_COMBOS, device=dev) < torch.empty(B, 1, device=dev).uniform_(0.0, 0.5)
        r = torch.where(drop, torch.zeros_like(r), r)
        s = r.sum(1, keepdim=True)
        # Fall back to uniform over unblocked combos if everything was dropped.
        uniform = unb / unb.sum(1, keepdim=True).clamp_min(1.0)
        return torch.where(s > 1e-12, r / s.clamp_min(1e-12), uniform)

    o2 = new_range(oop_r)
    i2 = new_range(ip_r)
    u = torch.rand(B, device=dev)
    spr = spr_min * (spr_max / spr_min) ** u
    x2 = x.clone()
    x2[:, :NUM_COMBOS] = o2
    x2[:, NUM_COMBOS : 2 * NUM_COMBOS] = i2
    x2[:, SCALAR_OFF] = torch.log1p(spr)
    x2[:, SCALAR_OFF + 1] = 1.0 / (1.0 + spr)
    return x2, o2, i2


def main() -> int:
    ap = argparse.ArgumentParser(description="Distil a turn teacher into the fast flat student")
    ap.add_argument("--teacher", required=True, help="Teacher checkpoint (.pt with .meta.json)")
    ap.add_argument("--train", nargs="+", required=True)
    ap.add_argument("--val", nargs="+", required=True)
    ap.add_argument("--arch", choices=("flat", "deepsets"), default="flat")
    ap.add_argument("--width", type=int, default=1536)
    ap.add_argument("--blocks", type=int, default=6)
    ap.add_argument("--ds-width", type=int, default=64)
    ap.add_argument("--ds-rounds", type=int, default=1)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch-size", type=int, default=256)
    ap.add_argument("--lr", type=float, default=1.5e-3)
    ap.add_argument("--synthetic-ratio", type=int, default=3, help="Synthetic rows per real row")
    ap.add_argument("--bf16", action="store_true")
    ap.add_argument("--num-workers", type=int, default=0)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_bf16 = bool(args.bf16 and device.type == "cuda" and torch.cuda.is_bf16_supported())

    t_state, t_width, t_blocks, t_zero_sum, t_meta, t_info = load_checkpoint(Path(args.teacher))
    ac = t_info["arch_cfg"]
    teacher = build_model(ac["arch"], t_width, t_blocks, t_zero_sum, int(ac["ds_width"]), int(ac["ds_rounds"])).to(device)
    teacher.load_state_dict(t_state)
    teacher.eval()
    for p in teacher.parameters():
        p.requires_grad_(False)

    train_paths = sorted(p for pat in args.train for p in (glob.glob(pat) or [pat]))
    val_paths = sorted(p for pat in args.val for p in (glob.glob(pat) or [pat]))
    train_ds = TurnShardDataset(train_paths, augment_g=True)
    val_ds = TurnShardDataset(val_paths, augment_g=False)
    ranges = train_ds.trained_ranges()
    spr_min, spr_max = max(ranges["spr_min"], 0.05), ranges["spr_max"]

    student = build_model(args.arch, args.width, args.blocks, "valid_opp", args.ds_width, args.ds_rounds).to(device)
    n_params = sum(p.numel() for p in student.parameters())
    s_desc = f"flat {args.width}x{args.blocks}" if args.arch == "flat" else f"deepsets W={args.ds_width}x{args.ds_rounds}"
    print(f"Distilling {ac['arch']} teacher -> {s_desc} ({n_params:,} params) "
          f"| real={len(train_ds):,} synthetic/real={args.synthetic_ratio} | device={device}")

    loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True, num_workers=args.num_workers,
                        pin_memory=(device.type == "cuda"), persistent_workers=(args.num_workers > 0))
    opt = torch.optim.AdamW(student.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs)
    gen = torch.Generator().manual_seed(args.seed)
    best = math.inf
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)

    for epoch in range(1, args.epochs + 1):
        t0 = time.time()
        student.train()
        loss_sum, batches = 0.0, 0
        for x, oop_r, ip_r, oop_y, ip_y, unb in loader:
            x, oop_r, ip_r = x.to(device), oop_r.to(device), ip_r.to(device)
            oop_y, ip_y, unb = oop_y.to(device), ip_y.to(device), unb.to(device)
            xs, os_, is_, ys_o, ys_i, us = [x], [oop_r], [ip_r], [oop_y], [ip_y], [unb]
            rake_targets = [student.rake_target(oop_y, ip_y, oop_r, ip_r)]
            with torch.no_grad():
                for _ in range(args.synthetic_ratio):
                    x2, o2, i2 = synthesize(x, oop_r, ip_r, unb, spr_min, spr_max, gen)
                    with torch.autocast("cuda", enabled=use_bf16, dtype=torch.bfloat16):
                        to, ti, tr = teacher(x2, o2, i2, unb, return_rake=True)
                    xs.append(x2); os_.append(o2); is_.append(i2); us.append(unb)
                    ys_o.append(to.float()); ys_i.append(ti.float()); rake_targets.append(tr.float())
            X, O, I = torch.cat(xs), torch.cat(os_), torch.cat(is_)
            YO, YI, U, RT = torch.cat(ys_o), torch.cat(ys_i), torch.cat(us), torch.cat(rake_targets)
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda", enabled=use_bf16, dtype=torch.bfloat16):
                po, pi, rk = student(X, O, I, U, return_rake=True)
                loss = compute_loss(po, pi, O, I, YO, YI, U) + (rk - RT).abs().mean()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(student.parameters(), 1.0)
            opt.step()
            loss_sum += float(loss.item())
            batches += 1
        sched.step()
        msg = f"Epoch {epoch:02d}/{args.epochs} ({time.time() - t0:.1f}s) | loss={loss_sum / max(batches, 1):.5f}"
        if epoch % 5 == 0 or epoch == args.epochs or epoch == 1:
            ev = evaluate_with_g_averaging(student, val_ds, device)
            v = ev["val_range_weighted_mae_pct_pot"]
            msg += f" | val_wMAE={v:.3f}% | worst10%={ev['val_worst_decile_mae_pct_pot']:.3f}%"
            if v < best:
                best = v
                torch.save({
                    "state_dict": student.state_dict(), "width": args.width, "blocks": args.blocks,
                    "ds_width": args.ds_width, "ds_rounds": args.ds_rounds,
                    "zero_sum": "valid_opp", "arch": args.arch, "abstraction_id": train_ds.abstraction_id,
                    "train_spots": len(train_ds), "distilled_from": os.path.basename(args.teacher),
                    "metrics": {k: val for k, val in ev.items() if k != "embeddings"},
                }, args.out)
        print(msg)

    # OOD detector on the student's own embedding (the teacher's statistics do not transfer).
    import json
    ckpt = torch.load(args.out, map_location=device, weights_only=True)
    student.load_state_dict(ckpt["state_dict"])
    student.eval()
    _, val_mahal, ood_path = fit_ood_detector(student, loader, val_ds, device, args.out)
    meta = dict(t_meta)
    meta.update({
        "arch": args.arch, "width": args.width, "blocks": args.blocks,
        "ds_width": args.ds_width, "ds_rounds": args.ds_rounds,
        "params": n_params, "zero_sum": "valid_opp",
        "distilled_from": os.path.basename(args.teacher), "train_spots": len(train_ds),
        "best_metrics": ckpt.get("metrics", {"val_range_weighted_mae_pct_pot": best}),
        "trained_ranges": ranges,
        "rake_free": ranges["rake_pct_max"] == 0.0 and ranges["rake_cap_bb_max"] == 0.0,
        "label_iters": train_ds.label_iters, "ood_stats_file": os.path.basename(ood_path),
        "ood_threshold": float(np.percentile(val_mahal, 99)),
    })
    with open(os.path.splitext(args.out)[0] + ".meta.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    print(f"Best student val_wMAE={best:.3f}% -> {args.out} (+ .meta.json, .ood.npz)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
