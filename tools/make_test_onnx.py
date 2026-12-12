#!/usr/bin/env python3
"""
Writes the tiny ONNX fixture used by `src-tauri/src/onnx_slot.rs` tests.

Graph: input [batch, 2711]
  cfvs = Slice(input, columns 0..2652) * 0.5      -> [batch, 2652]
  ood  = ReduceMean(input, axis 1, keepdims=0)    -> [batch]
It has no weights (a few hundred bytes), exposes a symbolic batch axis, and an OOD output, so the
tests exercise the same input/output contract as the real turn model without shipping a model.

Also writes `slice_scale.onnx` next to it: the same graph without the `ood` output, to test the
single-output case.

Usage:  python tools/make_test_onnx.py [out_path]
"""
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("src-tauri/tests/fixtures/slice_scale_ood.onnx")

inp = helper.make_tensor_value_info("input", TensorProto.FLOAT, ["batch", 2711])
cfvs = helper.make_tensor_value_info("cfvs", TensorProto.FLOAT, ["batch", 2652])
ood = helper.make_tensor_value_info("ood", TensorProto.FLOAT, ["batch"])

starts = numpy_helper.from_array(np.array([0], dtype=np.int64), "starts")
ends = numpy_helper.from_array(np.array([2652], dtype=np.int64), "ends")
axes = numpy_helper.from_array(np.array([1], dtype=np.int64), "axes")
half = numpy_helper.from_array(np.array([0.5], dtype=np.float32), "half")
mean_axes = numpy_helper.from_array(np.array([1], dtype=np.int64), "mean_axes")

nodes = [
    helper.make_node("Slice", ["input", "starts", "ends", "axes"], ["sliced"]),
    helper.make_node("Mul", ["sliced", "half"], ["cfvs"]),
    helper.make_node("ReduceMean", ["input", "mean_axes"], ["ood"], keepdims=0),
]
OUT.parent.mkdir(parents=True, exist_ok=True)


def write(name, graph_nodes, outputs, path):
    graph = helper.make_graph(graph_nodes, name, [inp], outputs, [starts, ends, axes, half, mean_axes])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)])
    model.ir_version = 9
    onnx.checker.check_model(model)
    path.write_bytes(model.SerializeToString())
    print(f"wrote {path} ({path.stat().st_size} bytes)")


write("slice_scale_ood", nodes, [cfvs, ood], OUT)
write("slice_scale", nodes[:2], [cfvs], OUT.with_name("slice_scale.onnx"))
