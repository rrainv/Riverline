#!/usr/bin/env python3
"""
INT8 quantization helpers for the turn model (numpy, onnx and onnxruntime only: no PyTorch).

Why not plain dynamic quantization: the input layer mixes normalized reaches (typically 0.002) with
scalars up to about 2-5. A per-tensor 8-bit scale set by the large values rounds every reach to zero,
so the quantized network stops seeing the ranges (the distilled student went from 2.59% to 9.77%
pot error). The variants below keep the input and output layers in FP32 and use per-channel weights.

Variants (cheapest to try first):
  keep_edges   per-channel weights, input and output layers left in FP32 (the recommended one)
  per_channel  per-channel weights, every layer quantized
  default      stock dynamic quantization (kept only to show the damage)
"""
from __future__ import annotations

import gc
from pathlib import Path

VARIANT_NAMES = ("keep_edges", "per_channel", "default")


def edge_matmul_nodes(model_path: Path) -> list[str]:
    """Names of the MatMul/Gemm nodes whose weights touch the 2,711-wide input or 2,652-wide output."""
    import onnx

    m = onnx.load(str(model_path), load_external_data=False)
    shapes = {i.name: tuple(i.dims) for i in m.graph.initializer}
    edge: list[str] = []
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
    del m
    gc.collect()
    return edge


def make_int8_variant(fp32_path: Path, name: str) -> Path:
    """Writes `<stem>_int8_<name>.onnx` next to `fp32_path` and returns its path."""
    from onnxruntime.quantization import QuantType, quantize_dynamic

    kw: dict = {}
    if name == "per_channel":
        kw = dict(per_channel=True)
    elif name == "keep_edges":
        kw = dict(per_channel=True, nodes_to_exclude=edge_matmul_nodes(fp32_path))
    elif name != "default":
        raise ValueError(f"unknown INT8 variant: {name}")
    out = fp32_path.with_name(f"{fp32_path.stem}_int8_{name}.onnx")
    quantize_dynamic(str(fp32_path), str(out), weight_type=QuantType.QInt8, **kw)
    gc.collect()
    return out
