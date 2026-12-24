#!/usr/bin/env python3
"""Exports a two-part turn network (`train_turn_split.py`) for the desktop solver.

    <out>.onnx         board part, once per solve:  board [B,52], board_scalars [B,2], places [B,1326,52]
                                                    -> keys, readout, context, unblocked
    <out>.pass.onnx    pass part, every pass:       those four for H hands of each board, cards [B,H,52],
                                                    ranges [B,L,2H], scalars [B,L,5] -> cfvs [B,L,2H], ood [B,L]
    <out>.manifest.json

    python tools/export_split_onnx.py --ckpt split.pt --out model.onnx [--validate-shard val.rtsd]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

from export_turn_onnx import FEATURE_LAYOUT, encode_val_batch, weighted_mae_pct
from train_turn_mlp import NUM_COMBOS, SCALAR_OFF, TurnShardDataset
from train_turn_split import BOARD_SCALARS, NUM_SCALARS, TurnSplitNet, river_places

BOARD_OUT = ["keys", "readout", "context", "unblocked"]


class BoardPart(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, board, board_scalars, places):
        return self.net.encode(board, board_scalars, places)


class PassPart(nn.Module):
    def __init__(self, net, mean, precision):
        super().__init__()
        self.net = net
        self.register_buffer("mean", torch.from_numpy(mean))
        self.familiar = nn.Linear(*precision.shape, bias=False)
        self.familiar.weight = nn.Parameter(torch.from_numpy(precision))  # symmetric

    def forward(self, keys, readout, context, unblocked, cards, ranges, scalars):
        """Only the hands somebody holds need an answer, so the tables, `cards` and the ranges may list any
        hands, in one order per board; `cards` marks the two cards of each. Spare places are all zeros."""
        n, l, hands = ranges.shape[0], ranges.shape[1], keys.shape[1]

        def unblocked_mass(opp):
            held = opp.view(n, l, hands)
            shared = torch.bmm(torch.bmm(held, cards), cards.transpose(1, 2)).view(n * l, hands)
            return opp.sum(1, keepdim=True) - shared + opp

        self.net._valid_opp_mass = unblocked_mass
        oop, ip = ranges[:, :, :hands], ranges[:, :, hands:]
        po, pi, _, emb = self.net.passes(keys, readout, context, unblocked, scalars, oop, ip)
        c = emb - self.mean
        ood = torch.sqrt(torch.clamp((self.familiar(c) * c).sum(1), min=0.0))
        return torch.cat([po, pi], 1).view(n, l, 2 * hands), ood.view(n, l)


def pass_inputs(x, encoded, net, pick):
    """Pass part inputs for the hands `pick` `[B,H]` of full rows `x` `[B,L,2711]`."""
    b = torch.arange(len(pick))[:, None]
    keys, readout, context, unblocked = encoded
    cards = net.card_inc.float()[pick]
    ranges = torch.cat([x[:, :, off : off + NUM_COMBOS].gather(2, pick[:, None].expand(-1, x.shape[1], -1)) for off in (0, NUM_COMBOS)], 2)
    return keys[b, pick], readout[b, pick], context, unblocked[b, pick], cards, ranges, x[:, :, SCALAR_OFF : SCALAR_OFF + NUM_SCALARS - BOARD_SCALARS]


def quantize(path: Path, layers: tuple[str, ...]) -> None:
    """The named layers of one part to 8 bits. Twice as fast in both parts for about 0.03% of the pot (2.40 against
    2.43% on 200 real flop questions, 1.74 against 1.77% on 96 made-up ones). The first layer of the pass part is not
    among them: it reads values of very different sizes, and at 8 bits it alone costs ten times that."""
    import onnx
    from onnxruntime.quantization import QuantType, quantize_dynamic

    names = [n.name for n in onnx.load(str(path)).graph.node if n.op_type in ("MatMul", "Gemm") and any(x in n.name for x in layers)]
    missing = [x for x in layers if not any(x in n for n in names)]
    if missing:
        raise SystemExit(f"No layer to quantize for {missing} in {path.name}")
    # The quantizer first rewrites a Gemm as MatMul + Add named "<name>_MatMul".
    names += [f"{n}_MatMul" for n in names]
    small = path.with_suffix(".tmp")
    quantize_dynamic(
        str(path), str(small), weight_type=QuantType.QInt8, per_channel=True, nodes_to_quantize=names,
        op_types_to_quantize=["MatMul", "Gemm"], extra_options={"MatMulConstBOnly": True},
    )
    small.replace(path)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ckpt", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--validate-shard", default=None)
    ap.add_argument("--validate-n", type=int, default=320)
    ap.add_argument("--int8", action="store_true", help="8-bit layers")
    a = ap.parse_args()
    ckpt, out = Path(a.ckpt), Path(a.out)
    saved = torch.load(ckpt, map_location="cpu", weights_only=True)
    meta = json.loads(ckpt.with_suffix(".meta.json").read_text(encoding="utf-8"))
    net = TurnSplitNet(**saved["split"])
    net.load_state_dict(saved["state_dict"])
    net.eval()
    z = np.load(ckpt.with_suffix(".ood.npz"))
    board_part, pass_part = BoardPart(net), PassPart(net, z["mean"], z["precision"])

    # Two boards with three situations each, so that no axis of size one is baked in.
    gen = np.random.default_rng(0)
    boards = torch.from_numpy(np.stack([np.sort(gen.choice(52, 4, replace=False)) for _ in range(2)]))
    oh = torch.zeros(2, 52).scatter_(1, boards, 1.0)
    dead = oh[:, net.c0_idx] + oh[:, net.c1_idx] > 0
    x = torch.zeros(2, 3, 2 * NUM_COMBOS + 52 + NUM_SCALARS)
    for off in (0, NUM_COMBOS):
        r = torch.from_numpy(gen.random((2, 3, NUM_COMBOS)).astype(np.float32)) * ~dead[:, None]
        x[:, :, off : off + NUM_COMBOS] = r / r.sum(2, keepdim=True)
    x[:, :, 2 * NUM_COMBOS : SCALAR_OFF] = oh[:, None]
    x[:, :, SCALAR_OFF:] = torch.tensor([1.0, 0.5, 0.5, 0.01, 0.2, 0.0, 0.5])
    board_in = (oh, x[:, 0, SCALAR_OFF + NUM_SCALARS - BOARD_SCALARS :], river_places(boards))
    # Every fourth hand holds the ranges; the answer for them must not depend on listing the others.
    pick = torch.arange(0, NUM_COMBOS, 4).expand(2, -1)
    kept = torch.zeros(NUM_COMBOS).index_fill_(0, pick[0], 1.0)
    for off in (0, NUM_COMBOS):
        x[:, :, off : off + NUM_COMBOS] *= kept
    everyone = torch.arange(NUM_COMBOS).expand(2, -1)
    with torch.no_grad():
        encoded = board_part(*board_in)
        few = pass_inputs(x, encoded, net, pick)
        want = pass_part(*few)
        alone = pass_part(*pass_inputs(x, encoded, net, everyone))[0][:, :, torch.cat([pick[0], pick[0] + NUM_COMBOS])]
    print(f"listing only the hands in play moves an answer by at most {(alone - want[0]).abs().max():.2e} of the pot")
    pass_path = out.with_suffix(".pass.onnx")
    axes = lambda names: {n: {0: "boards"} for n in names}
    common = dict(opset_version=17, do_constant_folding=True, dynamo=False)
    out.parent.mkdir(parents=True, exist_ok=True)
    b_in = ["board", "board_scalars", "places"]
    torch.onnx.export(board_part, board_in, str(out), input_names=b_in, output_names=BOARD_OUT, dynamic_axes=axes(b_in + BOARD_OUT), **common)
    p_in, p_out = BOARD_OUT + ["cards", "ranges", "scalars"], ["cfvs", "ood"]
    p_axes = {
        **{n: {0: "boards", 1: "hands"} for n in ("keys", "readout", "unblocked", "cards")}, "context": {0: "boards"},
        **{n: {0: "boards", 1: "situations", 2: "both_ranges"} for n in ("ranges", "cfvs")},
        **{n: {0: "boards", 1: "situations"} for n in ("scalars", "ood")},
    }
    torch.onnx.export(pass_part, few, str(pass_path), input_names=p_in, output_names=p_out, dynamic_axes=p_axes, **common)

    import onnxruntime as ort

    run_board = ort.InferenceSession(str(out), providers=["CPUExecutionProvider"])
    run_pass = ort.InferenceSession(str(pass_path), providers=["CPUExecutionProvider"])
    enc = run_board.run(None, dict(zip(b_in, (t.numpy() for t in board_in))))
    answer = lambda session, enc, x, pick: session.run(
        None, dict(zip(p_in, (t.numpy() for t in pass_inputs(x, tuple(map(torch.from_numpy, enc)), net, pick))))
    )
    got = answer(run_pass, enc, x, pick)
    for name, g, w in zip(p_out, got, want):
        print(f"parity {name}: largest difference {np.abs(g - w.numpy()).max():.2e} on a scale of {np.abs(w.numpy()).max():.2f}")

    if a.int8:
        fp32 = got
        # In 32 bits stay the first layer of the board part, the two that write the tables, and the first of the pass
        # part: at 8 bits that one alone costs 0.3% of the pot.
        quantize(out, ("/phi.2/", "/phi.4/", "/board_mlp.0/", "/board_mlp.2/", "/probe.", "/ctx_mlps.", "/upd_mlps."))
        quantize(pass_path, ("/blocks.", "/coef/", "/skip/", "/familiar/"))
        run_board = ort.InferenceSession(str(out), providers=["CPUExecutionProvider"])
        enc = run_board.run(None, dict(zip(b_in, (t.numpy() for t in board_in))))
        run_pass = ort.InferenceSession(str(pass_path), providers=["CPUExecutionProvider"])
        got = answer(run_pass, enc, x, pick)
        print(f"8-bit layers move an answer by {np.abs(got[0] - fp32[0]).mean():.2e} of the pot on average")
    report = None
    if a.validate_shard:
        vx, orr, irr, oy, iy, _ = encode_val_batch(TurnShardDataset([a.validate_shard], augment_g=False), a.validate_n)
        preds = []
        for s in range(0, len(vx), 32):
            v = vx[s : s + 32]
            pl = river_places(torch.from_numpy(v[:, 2 * NUM_COMBOS : SCALAR_OFF]).topk(4, 1).indices).numpy()
            enc = run_board.run(None, dict(zip(b_in, (v[:, 2 * NUM_COMBOS : SCALAR_OFF], v[:, SCALAR_OFF + NUM_SCALARS - BOARD_SCALARS :], pl))))
            preds.append(answer(run_pass, enc, torch.from_numpy(v[:, None]), everyone[:1].expand(len(v), -1))[0][:, 0])
        report = {"spots": len(vx), "w_mae_pct": weighted_mae_pct(np.concatenate(preds), orr, irr, oy, iy)}
        print("exact held-out spots:", report)

    r = meta.get("trained_ranges") or {}
    manifest = {
        "schema": 1, "abstraction": meta["abstraction"] or meta["abstraction_name"], "featureLayout": FEATURE_LAYOUT,
        "rakeFree": bool(meta["rake_free"]), "trainedRakePctMax": r["rake_pct_max"], "trainedRakeCapBbMax": r["rake_cap_bb_max"],
        "arch": "split", "trainedSprMin": r["spr_min"], "trainedSprMax": r["spr_max"],
        "trainedPotMin": r["pot_min"], "trainedPotMax": r["pot_max"], "trainSpots": int(meta["seed_spots"]),
        "labelIters": int(meta["label_iters"] or 0), "valWMaePct": report and report["w_mae_pct"],
        "oodThreshold": meta["ood_threshold"], "oodOutput": True, "zeroSum": "valid_opp", "exporter": "export_split_onnx 2",
        "distilledFrom": meta["distilled_from"], "int8Variant": "split" if a.int8 else None, "exportValidation": report, "solverVersion": meta["solver_version"],
    }
    out.with_suffix(".manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB), {pass_path} ({pass_path.stat().st_size / 1e6:.1f} MB) and the manifest")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
