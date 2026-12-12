#!/usr/bin/env python3
"""
Stratified held-out validation of an exported turn CFV model (FP32 or INT8 `.onnx`).

Reports range-weighted MAE (% pot, the trainer's `val_wMAE`) overall and split by:
  - range kind   (realistic / recursive / nodelock, from the shard's `range_kind` byte)
  - SPR bucket   (<1, 1-3, 3-6, 6+)
  - board texture (paired / monotone-or-3-suited / two-tone / rainbow)
so distribution shift shows up instead of hiding inside one aggregate. Uses |G|-averaging over the
board's suit stabilizer exactly like `train_turn_mlp.evaluate_with_g_averaging`.

Needs only numpy and onnxruntime (no PyTorch).

  python tools/validate_turn_model.py --shard data/turn_val_400it.rtsd --model models/turn.onnx [--max-spots 1000]
"""
from __future__ import annotations

import argparse
import itertools
import math
import struct

import numpy as np
import onnxruntime as ort

N = 1326
RECORD = np.dtype([
    ("board", "u1", 4), ("kind", "u1"), ("pad", "u1", 3), ("pot", "<f4"), ("stack", "<f4"),
    ("rake", "<f4"), ("cap", "<f4"), ("expl", "<f4"),
    ("oop_r", "<f4", N), ("ip_r", "<f4", N), ("oop_y", "<f4", N), ("ip_y", "<f4", N),
])
KIND = {0: "realistic", 1: "recursive", 2: "nodelock"}

C0 = np.empty(N, int); C1 = np.empty(N, int); P2I = np.full((52, 52), -1)
_k = 0
for _a in range(52):
    for _b in range(_a + 1, 52):
        C0[_k] = _a; C1[_k] = _b; P2I[_a, _b] = P2I[_b, _a] = _k; _k += 1
PERMS = list(itertools.permutations(range(4)))
PERM_CARD = np.empty((24, 52), int); PERM_COMBO = np.empty((24, N), int)
for _i, _p in enumerate(PERMS):
    for _c in range(52):
        _r, _s = divmod(_c, 4); PERM_CARD[_i, _c] = _r * 4 + _p[_s]
    PERM_COMBO[_i] = P2I[PERM_CARD[_i, C0], PERM_CARD[_i, C1]]


def stabilizer(board) -> list[int]:
    suit_ranks = [[] for _ in range(4)]
    for c in board:
        r, s = divmod(int(c), 4); suit_ranks[s].append(r)
    keys = [(-len(x), tuple(-v for v in sorted(x, reverse=True))) for x in suit_ranks]
    out = []
    for i, p in enumerate(PERMS):
        inv = [0] * 4
        for old, new in enumerate(p): inv[new] = old
        ks = [keys[inv[j]] for j in range(4)]
        if ks[0] <= ks[1] <= ks[2] <= ks[3]: out.append(i)
    return out


def load(path: str, max_spots: int | None):
    with open(path, "rb") as f:
        hdr = f.read(32)
    magic, ver, abs_id, n, iters, rb = struct.unpack("<4sIIIII", hdr[:24])
    if magic != b"RTSD" or ver != 1 or rb != RECORD.itemsize:
        raise ValueError(f"not an RTSD v1 shard: {path}")
    recs = np.fromfile(path, dtype=RECORD, offset=32, count=n if max_spots is None else min(n, max_spots))
    return recs, abs_id, iters


def features(r, p: int) -> np.ndarray:
    board = PERM_CARD[p, r["board"].astype(int)]
    oh = np.zeros(52, np.float32); oh[board] = 1
    o = np.zeros(N, np.float32); i = np.zeros(N, np.float32)
    o[PERM_COMBO[p]] = r["oop_r"]; i[PERM_COMBO[p]] = r["ip_r"]
    pot = float(r["pot"]); spr = float(r["stack"]) / max(pot, 1e-6)
    ranks, suits = board // 4, board % 4
    paired = 1.0 if len(set(ranks.tolist())) < 4 else 0.0
    ms = max(np.bincount(suits, minlength=4).tolist()) / 4.0
    sc = np.array([math.log1p(spr), 1 / (1 + spr), math.log1p(pot) / 5, float(r["rake"]), float(r["cap"]) / 5, paired, ms], np.float32)
    return np.concatenate([o, i, oh, sc])


def texture(board) -> str:
    ranks = [int(c) // 4 for c in board]; suits = [int(c) % 4 for c in board]
    if len(set(ranks)) < 4: return "paired"
    ms = max(np.bincount(suits, minlength=4))
    return "mono3+" if ms >= 3 else ("two-tone" if ms == 2 else "rainbow")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shard", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--max-spots", type=int, default=None)
    ap.add_argument("--threads", type=int, default=8)
    a = ap.parse_args()

    recs, abs_id, iters = load(a.shard, a.max_spots)
    so = ort.SessionOptions(); so.intra_op_num_threads = a.threads
    sess = ort.InferenceSession(a.model, so, providers=["CPUExecutionProvider"])
    iname = sess.get_inputs()[0].name
    print(f"{len(recs)} spots | abstraction_id={abs_id} | label iters={iters}")

    rows = []
    for r in recs:
        board = r["board"].astype(int)
        gs = stabilizer(board)
        out = sess.run(None, {iname: np.stack([features(r, p) for p in gs]).astype(np.float32)})[0]
        po = np.zeros(N); pi = np.zeros(N)
        for j, p in enumerate(gs):
            po += out[j, :N][PERM_COMBO[p]]; pi += out[j, N:2 * N][PERM_COMBO[p]]
        po /= len(gs); pi /= len(gs)
        ro = r["oop_r"].astype(float); ri = r["ip_r"].astype(float)
        eo = np.abs(po - r["oop_y"]); ei = np.abs(pi - r["ip_y"])
        blocked = np.zeros(52, bool); blocked[board] = True
        unb = ~(blocked[C0] | blocked[C1])
        wm = 0.5 * ((eo * ro).sum() / ro.sum() + (ei * ri).sum() / ri.sum()) * 100
        am = 0.5 * (eo[unb].mean() + ei[unb].mean()) * 100
        rows.append((KIND.get(int(r["kind"]), "?"), float(r["stack"]) / float(r["pot"]), texture(board), wm, am))

    w = np.array([x[3] for x in rows])
    print(f"\nALL  n={len(rows)}  wMAE={w.mean():.3f}%  allMAE={np.mean([x[4] for x in rows]):.3f}%  worst10%={np.sort(w)[int(len(w) * 0.9):].mean():.3f}%")

    def report(title, keyf):
        print(f"\n-- by {title} --")
        groups: dict = {}
        for x in rows: groups.setdefault(keyf(x), []).append(x)
        for g in sorted(groups):
            v = groups[g]
            print(f"{str(g):>12}  n={len(v):5d}  wMAE={np.mean([q[3] for q in v]):6.3f}%  allMAE={np.mean([q[4] for q in v]):6.3f}%")

    report("range kind", lambda x: x[0])
    report("SPR bucket", lambda x: "a: <1" if x[1] < 1 else "b: 1-3" if x[1] < 3 else "c: 3-6" if x[1] < 6 else "d: 6+")
    report("board texture", lambda x: x[2])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
