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


_EDGE_NAME_TOKENS = (
    "in_proj",
    "out_head",
    "phi.0",
    "phi_0",
    "head.2",
    "head_2",
    "board_mlp.0",
    "board_mlp_0",
    "rake_head",
)


def edge_matmul_nodes(model_path: Path) -> list[str]:
    """Names of input/output/rake edge MatMul/Gemm nodes for both flat MLPs and DeepSets models.

    Matches:
      - Flat MLP: weight initializer dims containing 2711 or 2652, or node/input names containing
        `in_proj` / `out_head`
      - DeepSets: node/input names containing `phi.0` / `phi_0` / `head.2` / `head_2` /
        `board_mlp.0` / `board_mlp_0` / `rake_head`
      - Fallback: if fewer than 2 MatMul/Gemm nodes matched by dimension or name, includes the
        first and last MatMul/Gemm nodes in topological order.
    """
    import onnx

    m = onnx.load(str(model_path), load_external_data=False)
    shapes = {i.name: tuple(i.dims) for i in m.graph.initializer}
    all_mm = [n for n in m.graph.node if n.op_type in ("MatMul", "Gemm")]
    matched: list = []
    seen_names: set[str] = set()

    def _add_node(node) -> None:
        if node.name and node.name not in seen_names:
            seen_names.add(node.name)
            matched.append(node)

    for n in all_mm:
        dims = [d for name in n.input for d in shapes.get(name, ())]
        haystack = " ".join([n.name, *n.input]).lower()
        if (2711 in dims or 2652 in dims) or any(tok in haystack for tok in _EDGE_NAME_TOKENS):
            _add_node(n)

    if len(matched) < 2 and all_mm:
        _add_node(all_mm[0])
        if len(all_mm) > 1:
            _add_node(all_mm[-1])

    edge: list[str] = []
    for n in matched:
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
        excluded = edge_matmul_nodes(fp32_path)
        assert len(excluded) >= 2, (
            f"keep_edges expected >= 2 excluded MatMul/Gemm nodes, got {excluded!r} for {fp32_path}"
        )
        kw = dict(per_channel=True, nodes_to_exclude=excluded)
    elif name != "default":
        raise ValueError(f"unknown INT8 variant: {name}")
    out = fp32_path.with_name(f"{fp32_path.stem}_int8_{name}.onnx")
    quantize_dynamic(str(fp32_path), str(out), weight_type=QuantType.QInt8, **kw)
    gc.collect()
    return out
