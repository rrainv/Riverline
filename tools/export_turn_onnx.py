#!/usr/bin/env python3
"""
Exports a trained `TurnCfvMlp` PyTorch checkpoint (`.pt` + `.meta.json`) into a standalone
ONNX graph with exact `[batch, 2711] -> [batch, 2652]` IO (including in-graph board blocker
masking and exact zero-sum pot conservation) matching `src-tauri/src/onnx_slot.rs`.

Usage:
  python tools/export_turn_onnx.py --ckpt models/turn_mlp_25k_w1024.pt --out models/turn_mlp_25k_v1.onnx
  python tools/export_turn_onnx.py --ckpt models/turn_mlp_25k_w1024.pt --out models/turn_mlp_25k_v1.onnx --quantize-int8
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

from train_turn_mlp import C0_ARR, C1_ARR, NUM_COMBOS, TurnCfvMlp


class TurnCfvOnnxWrapper(nn.Module):
    """Wraps TurnCfvMlp so ONNX consumers only pass the flat `[B, 2711]` feature tensor."""

    def __init__(self, core: TurnCfvMlp):
        super().__init__()
        self.core = core
        self.register_buffer("c0_idx", torch.from_numpy(C0_ARR.astype(np.int64)))
        self.register_buffer("c1_idx", torch.from_numpy(C1_ARR.astype(np.int64)))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        oop_r = x[:, :NUM_COMBOS]
        ip_r = x[:, NUM_COMBOS : 2 * NUM_COMBOS]
        board_oh = x[:, 2 * NUM_COMBOS : 2 * NUM_COMBOS + 52]
        # Combo is unblocked iff neither of its two cards appears on the 4-card turn board
        b0 = board_oh.index_select(1, self.c0_idx)
        b1 = board_oh.index_select(1, self.c1_idx)
        unblocked = (1.0 - torch.clamp(b0 + b1, 0.0, 1.0))
        out_oop, out_ip = self.core(x, oop_r, ip_r, unblocked, return_embedding=False)
        return torch.cat([out_oop, out_ip], dim=1)


def main() -> int:
    parser = argparse.ArgumentParser(description="Export TurnCfvMlp checkpoint to ONNX")
    parser.add_argument("--ckpt", required=True, type=str, help="Path to trained .pt checkpoint")
    parser.add_argument("--out", required=True, type=str, help="Destination .onnx path")
    parser.add_argument("--quantize-int8", action="store_true", help="Also emit dynamic int8 quantized .onnx")
    args = parser.parse_args()

    ckpt_path = Path(args.ckpt)
    meta_path = ckpt_path.with_suffix(".meta.json")
    width = 1024
    blocks = 4
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        width = int(meta.get("width", width))
        blocks = int(meta.get("blocks", blocks))

    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=True)
    if isinstance(ckpt, dict) and ("state_dict" in ckpt or "model_state_dict" in ckpt):
        width = int(ckpt.get("width", width))
        blocks = int(ckpt.get("blocks", blocks))
        state = ckpt.get("state_dict") or ckpt.get("model_state_dict")
    else:
        state = ckpt

    core = TurnCfvMlp(in_dim=2711, width=width, blocks=blocks)
    core.load_state_dict(state)
    core.eval()

    wrapper = TurnCfvOnnxWrapper(core)
    wrapper.eval()

    dummy = torch.zeros((1, 2711), dtype=torch.float32)
    dummy[0, :10] = 0.1
    dummy[0, NUM_COMBOS : NUM_COMBOS + 10] = 0.1
    dummy[0, 2 * NUM_COMBOS + 0] = 1.0
    dummy[0, 2 * NUM_COMBOS + 5] = 1.0
    dummy[0, 2 * NUM_COMBOS + 14] = 1.0
    dummy[0, 2 * NUM_COMBOS + 31] = 1.0

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    torch.onnx.export(
        wrapper,
        (dummy,),
        str(out_path),
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
        input_names=["input"],
        output_names=["cfvs"],
        dynamic_axes={"input": {0: "batch"}, "cfvs": {0: "batch"}},
    )
    print(f"Exported FP32 ONNX -> {out_path} ({out_path.stat().st_size / (1024 * 1024):.2f} MB)")

    try:
        import onnxruntime as ort

        with torch.no_grad():
            ref = wrapper(dummy).numpy()
        sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
        got = sess.run(None, {"input": dummy.numpy()})[0]
        max_diff = float(np.max(np.abs(ref - got)))
        print(f"ONNX Runtime parity check: max|diff| = {max_diff:.2e}")
    except ImportError:
        print("onnxruntime not installed; skipping numeric parity check.")

    if args.quantize_int8:
        try:
            from onnxruntime.quantization import QuantType, quantize_dynamic

            q_path = out_path.with_name(f"{out_path.stem}_int8.onnx")
            quantize_dynamic(str(out_path), str(q_path), weight_type=QuantType.QInt8)
            print(f"Quantized INT8 ONNX -> {q_path} ({q_path.stat().st_size / (1024 * 1024):.2f} MB)")
        except ImportError:
            print("WARNING: Install onnxruntime to run --quantize-int8 (pip install onnxruntime).")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
