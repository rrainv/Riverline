#!/usr/bin/env python3
"""
Exports a trained turn model checkpoint (flat MLP or DeepSets) (`.pt` + `.meta.json` [+ `.ood.npz`]) into a standalone
ONNX graph with exact `[batch, 2711] -> [batch, 2652]` IO (including in-graph board blocker masking
and the exact zero-sum pot projection) matching `src-tauri/src/onnx_slot.rs`.

When `<ckpt>.ood.npz` exists (written by `train_turn_mlp.py`), the graph gets a second output
`ood` `[batch]`: the Mahalanobis distance of the penultimate embedding from the training
distribution. The desktop solver counts rows above the manifest's `oodThreshold` and flags the
solve as out-of-distribution.

Also writes `<out>.manifest.json` (the model card that `pack_model.py` embeds in the `.rlm`).

Usage:
  python tools/export_turn_onnx.py --ckpt models/turn_mlp.pt --out models/turn_mlp.onnx
  python tools/export_turn_onnx.py --ckpt models/turn_mlp.pt --out models/turn_mlp.onnx \
      --quantize-int8 --validate-shard data/turn_val_400it.rtsd --validate-n 200
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

from train_turn_mlp import (
    ABSTRACTION_NAMES,
    C0_ARR,
    C1_ARR,
    NUM_COMBOS,
    TurnCfvBase,
    TurnShardDataset,
    board_canonical_and_stabilizer,
    build_model,
)

FEATURE_LAYOUT = "turn-v1-2711"
EXPORTER_VERSION = "export_turn_onnx 3"


class TurnCfvOnnxWrapper(nn.Module):
    """Wraps a turn model so ONNX consumers only pass the flat `[B, 2711]` feature tensor."""

    def __init__(self, core: TurnCfvBase, ood_mean: np.ndarray | None = None, ood_precision: np.ndarray | None = None):
        super().__init__()
        self.core = core
        self.register_buffer("c0_idx", torch.from_numpy(C0_ARR.astype(np.int64)))
        self.register_buffer("c1_idx", torch.from_numpy(C1_ARR.astype(np.int64)))
        self.has_ood = ood_mean is not None and ood_precision is not None
        if self.has_ood:
            self.register_buffer("ood_mean", torch.from_numpy(ood_mean.astype(np.float32)))
            self.register_buffer("ood_precision", torch.from_numpy(ood_precision.astype(np.float32)))

    def forward(self, x: torch.Tensor):
        oop_r = x[:, :NUM_COMBOS]
        ip_r = x[:, NUM_COMBOS : 2 * NUM_COMBOS]
        board_oh = x[:, 2 * NUM_COMBOS : 2 * NUM_COMBOS + 52]
        # Combo is unblocked iff neither of its two cards appears on the 4-card turn board
        b0 = board_oh.index_select(1, self.c0_idx)
        b1 = board_oh.index_select(1, self.c1_idx)
        unblocked = 1.0 - torch.clamp(b0 + b1, 0.0, 1.0)
        out_oop, out_ip, emb = self.core(x, oop_r, ip_r, unblocked, return_embedding=True)
        cfvs = torch.cat([out_oop, out_ip], dim=1)
        if not self.has_ood:
            return cfvs
        centered = emb - self.ood_mean
        d2 = ((centered @ self.ood_precision) * centered).sum(dim=1)
        return cfvs, torch.sqrt(torch.clamp(d2, min=0.0))


def load_checkpoint(ckpt_path: Path):
    meta_path = ckpt_path.with_suffix(".meta.json")
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=True)
    if isinstance(ckpt, dict) and ("state_dict" in ckpt or "model_state_dict" in ckpt):
        state = ckpt.get("state_dict") or ckpt.get("model_state_dict")
        width = int(ckpt.get("width", meta.get("width", 1024)))
        blocks = int(ckpt.get("blocks", meta.get("blocks", 4)))
        # Checkpoints written before the valid-opponent projection fix have no `zero_sum` key and
        # were trained with the legacy projection: keep reproducing them exactly.
        zero_sum = ckpt.get("zero_sum", meta.get("zero_sum", "legacy"))
        info = {k: ckpt.get(k) for k in ("abstraction_id", "train_spots", "metrics")}
        arch_cfg = {k: ckpt.get(k, meta.get(k, d)) for k, d in (("arch", "flat"), ("ds_width", 128), ("ds_rounds", 2))}
    else:
        state, width, blocks = ckpt, int(meta.get("width", 1024)), int(meta.get("blocks", 4))
        zero_sum = meta.get("zero_sum", "legacy")
        info = {}
        arch_cfg = {k: meta.get(k, d) for k, d in (("arch", "flat"), ("ds_width", 128), ("ds_rounds", 2))}
    info["arch_cfg"] = arch_cfg
    return state, width, blocks, zero_sum, meta, info


def dummy_input() -> torch.Tensor:
    dummy = torch.zeros((1, 2711), dtype=torch.float32)
    dummy[0, :10] = 0.1
    dummy[0, NUM_COMBOS : NUM_COMBOS + 10] = 0.1
    for card in (0, 5, 14, 31):
        dummy[0, 2 * NUM_COMBOS + card] = 1.0
    return dummy


def encode_val_batch(ds: TurnShardDataset, n: int):
    """First stabilizer permutation per record (no |G|-averaging) -> x, labels, reaches."""
    xs, oy, iy, orr, irr, unbs = [], [], [], [], [], []
    for idx in range(min(n, len(ds))):
        rec = ds._get_rec(idx)
        p_idx = board_canonical_and_stabilizer(rec["board"])[0]
        x, o_r, i_r, o_y, i_y, unb = ds.encode_record(rec, p_idx)
        xs.append(x); orr.append(o_r); irr.append(i_r); oy.append(o_y); iy.append(i_y); unbs.append(unb)
    return (np.stack(xs), np.stack(orr), np.stack(irr), np.stack(oy), np.stack(iy), np.stack(unbs))


def weighted_mae_pct(pred: np.ndarray, orr, irr, oy, iy) -> float:
    """Range-weighted MAE (% pot), same definition as `evaluate_with_g_averaging`."""
    po, pi = pred[:, :NUM_COMBOS], pred[:, NUM_COMBOS : 2 * NUM_COMBOS]
    eo = np.abs(po - oy)
    ei = np.abs(pi - iy)
    wo = (eo * orr).sum(1) / np.maximum(orr.sum(1), 1e-8)
    wi = (ei * irr).sum(1) / np.maximum(irr.sum(1), 1e-8)
    return float(np.mean(0.5 * (wo + wi)) * 100.0)


def _edge_matmul_nodes(model_path: Path) -> list[str]:
    """Names of the MatMul/Gemm nodes whose weights touch the 2,711-wide input or 2,652-wide output."""
    import onnx

    m = onnx.load(str(model_path), load_external_data=False)
    shapes = {i.name: tuple(i.dims) for i in m.graph.initializer}
    edge = []
    for n in m.graph.node:
        if n.op_type not in ("MatMul", "Gemm"):
            continue
        dims = [d for name in n.input for d in shapes.get(name, ())]
        if 2711 in dims or 2652 in dims:
            edge.append(n.name)
            if n.op_type == "Gemm":
                # ONNX Runtime's quantizer first rewrites Gemm as MatMul + Add named "<name>_MatMul";
                # the exclusion list must use that name or the node is quantized anyway.
                edge.append(f"{n.name}_MatMul")
    return edge


def make_int8_variants(fp32_path: Path) -> dict[str, Path]:
    """Dynamic INT8 variants. The input layer is the dangerous one: its input mixes values near 1e-3
    (normalized reaches) with values up to about 5 (log-SPR, pot), and a per-tensor 8-bit scale set by
    the large values rounds every reach to zero, so the network stops seeing the ranges."""
    from onnxruntime.quantization import QuantType, quantize_dynamic

    edge = _edge_matmul_nodes(fp32_path)
    variants = {
        "default": dict(),
        "per_channel": dict(per_channel=True),
        "keep_edges": dict(per_channel=True, nodes_to_exclude=edge),
    }
    out = {}
    for name, kw in variants.items():
        path = fp32_path.with_name(f"{fp32_path.stem}_int8_{name}.onnx")
        quantize_dynamic(str(fp32_path), str(path), weight_type=QuantType.QInt8, **kw)
        out[name] = path
        print(f"Quantized INT8 variant '{name}' -> {path.name} ({path.stat().st_size / (1024 * 1024):.2f} MB)"
              + (f", FP32 nodes kept: {len(edge) // 2 if any(e.endswith('_MatMul') for e in edge) else len(edge)}" if name == "keep_edges" else ""))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Export a turn model checkpoint to ONNX")
    parser.add_argument("--ckpt", required=True, type=str, help="Path to trained .pt checkpoint")
    parser.add_argument("--out", required=True, type=str, help="Destination .onnx path")
    parser.add_argument("--quantize-int8", action="store_true", help="Also emit dynamic int8 quantized .onnx")
    parser.add_argument("--validate-shard", type=str, default=None, help="Held-out .rtsd to score FP32/INT8 ONNX on")
    parser.add_argument("--validate-n", type=int, default=200, help="Spots to score when --validate-shard is set")
    parser.add_argument("--no-ood", action="store_true", help="Do not add the OOD output even if stats exist")
    args = parser.parse_args()

    ckpt_path = Path(args.ckpt)
    state, width, blocks, zero_sum, meta, info = load_checkpoint(ckpt_path)

    ac = info["arch_cfg"]
    core = build_model(ac["arch"], width, blocks, zero_sum, int(ac["ds_width"]), int(ac["ds_rounds"]))
    core.load_state_dict(state)
    core.eval()

    ood_mean = ood_precision = None
    ood_path = ckpt_path.with_suffix(".ood.npz")
    if ood_path.exists() and not args.no_ood:
        z = np.load(ood_path)
        ood_mean, ood_precision = z["mean"], z["precision"]
    wrapper = TurnCfvOnnxWrapper(core, ood_mean, ood_precision)
    wrapper.eval()

    dummy = dummy_input()
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    output_names = ["cfvs", "ood"] if wrapper.has_ood else ["cfvs"]
    dynamic_axes = {"input": {0: "batch"}, "cfvs": {0: "batch"}}
    if wrapper.has_ood:
        dynamic_axes["ood"] = {0: "batch"}

    torch.onnx.export(
        wrapper,
        (dummy,),
        str(out_path),
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
        input_names=["input"],
        output_names=output_names,
        dynamic_axes=dynamic_axes,
    )
    print(f"Exported FP32 ONNX -> {out_path} ({out_path.stat().st_size / (1024 * 1024):.2f} MB) outputs={output_names}")

    import onnxruntime as ort

    # Parity on a real-shaped batch of 4 (not one dummy row): batch > 1 must work.
    gen = np.random.default_rng(0)
    xb = np.zeros((4, 2711), dtype=np.float32)
    for r in range(4):
        r1 = gen.random(NUM_COMBOS).astype(np.float32); r1[gen.random(NUM_COMBOS) < 0.4] = 0
        r2 = gen.random(NUM_COMBOS).astype(np.float32); r2[gen.random(NUM_COMBOS) < 0.4] = 0
        xb[r, :NUM_COMBOS] = r1 / max(r1.sum(), 1e-8)
        xb[r, NUM_COMBOS : 2 * NUM_COMBOS] = r2 / max(r2.sum(), 1e-8)
        xb[r, 2 * NUM_COMBOS + gen.choice(52, 4, replace=False)] = 1.0
        xb[r, 2 * NUM_COMBOS + 52 : 2 * NUM_COMBOS + 59] = [1.0, 0.5, 0.5, 0.0, 0.0, 0.0, 0.5]
    with torch.no_grad():
        ref = wrapper(torch.from_numpy(xb))
    ref_list = list(ref) if isinstance(ref, tuple) else [ref]
    sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
    got = sess.run(None, {"input": xb})
    for name, r, g in zip(output_names, ref_list, got):
        denom = max(float(np.max(np.abs(r.numpy()))), 1.0)
        print(f"ONNX Runtime parity ({name}, batch 4): max|diff| = {float(np.max(np.abs(r.numpy() - g))):.2e} (scale {denom:.2f})")

    int8_variants: dict[str, Path] = {}
    if args.quantize_int8:
        int8_variants = make_int8_variants(out_path)

    val_report = None
    chosen = None
    if args.validate_shard:
        ds = TurnShardDataset([args.validate_shard], augment_g=False)
        x, orr, irr, oy, iy, _ = encode_val_batch(ds, args.validate_n)
        val_report = {"spots": int(len(x))}
        scored = [("fp32", out_path)] + [(f"int8_{k}", v) for k, v in int8_variants.items()]
        for tag, path in scored:
            s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
            preds = np.concatenate([s.run(None, {"input": x[i : i + 49]})[0] for i in range(0, len(x), 49)], axis=0)
            val_report[f"{tag}_w_mae_pct"] = weighted_mae_pct(preds, orr, irr, oy, iy)
            print(f"{tag:22s} weighted MAE on {len(x)} held-out spots: {val_report[f'{tag}_w_mae_pct']:.3f}% pot")
        if int8_variants:
            best = min(int8_variants, key=lambda k: val_report[f"int8_{k}_w_mae_pct"])
            chosen = best
            val_report["int8_variant"] = best
            val_report["int8_penalty_pct"] = val_report[f"int8_{best}_w_mae_pct"] - val_report["fp32_w_mae_pct"]
            print(f"Best INT8 variant: {best} (penalty {val_report['int8_penalty_pct']:+.3f}% pot vs FP32)")
            if val_report["int8_penalty_pct"] > 0.1:
                print("WARNING: every INT8 variant loses more than 0.1% pot; ship the FP32 model instead.")
    elif int8_variants:
        chosen = "keep_edges"
        print("No --validate-shard given: defaulting to the 'keep_edges' INT8 variant (unscored).")

    if chosen is not None:
        final = out_path.with_name(f"{out_path.stem}_int8.onnx")
        int8_variants[chosen].replace(final)
        for k, v in int8_variants.items():
            if k != chosen and v.exists():
                v.unlink()
        print(f"INT8 model -> {final} (variant '{chosen}')")

    ranges = meta.get("trained_ranges") or {}
    metrics = (meta.get("best_metrics") or info.get("metrics") or {}) or {}
    abstraction_id = meta.get("abstraction_id", info.get("abstraction_id"))
    manifest = {
        "schema": 1,
        "abstraction": meta.get("abstraction") or ABSTRACTION_NAMES.get(abstraction_id, "unknown"),
        "featureLayout": FEATURE_LAYOUT,
        "rakeFree": bool(meta.get("rake_free", True)),
        "trainedRakePctMax": ranges.get("rake_pct_max", 0.0),
        "trainedRakeCapBbMax": ranges.get("rake_cap_bb_max", 0.0),
        "arch": ac["arch"],
        "trainedSprMin": ranges.get("spr_min", 0.35),
        "trainedSprMax": ranges.get("spr_max", 10.0),
        "trainedPotMin": ranges.get("pot_min", 4.0),
        "trainedPotMax": ranges.get("pot_max", 40.0),
        "trainSpots": int(meta.get("train_spots") or info.get("train_spots") or 0),
        "labelIters": int(meta.get("label_iters") or 0),
        "valWMaePct": metrics.get("val_range_weighted_mae_pct_pot"),
        "oodThreshold": meta.get("ood_threshold"),
        "oodOutput": bool(wrapper.has_ood),
        "zeroSum": zero_sum,
        "exporter": EXPORTER_VERSION,
        "int8Variant": chosen,
    }
    if val_report:
        manifest["exportValidation"] = val_report
    manifest_path = out_path.with_suffix(".manifest.json")
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Wrote model manifest -> {manifest_path}")
    if ranges == {}:
        print("WARNING: checkpoint meta has no trained_ranges; manifest uses the golden_v1 defaults (SPR 0.35-10, pot 4-40bb).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
