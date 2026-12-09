"""
Offline Local Trainer for Riverline M3 Quantized Neural CFV Leaf Net.
Pure NumPy deterministic Residual MLP (26 -> 64 -> 64 -> 20) with AdamW + cosine LR,
Huber per-decile loss + range-level EV conservation loss, and int8 quantization export.

Usage: python tools/train_cfv_net.py
"""
import json
import math
import os
import struct
import time
import numpy as np

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DATASET_PATH = os.path.join(ROOT_DIR, "tools", "data", "cfv-river-dataset-v1.json")
OUT_DIR = os.path.join(ROOT_DIR, "public", "assets", "models")
BIN_PATH = os.path.join(OUT_DIR, "cfv-leaf-v1.bin")
META_PATH = os.path.join(OUT_DIR, "cfv-leaf-v1.meta.json")

IN_DIM = 26
H1_DIM = 96
H2_DIM = 96
OUT_DIM = 20
NUM_DECILES = 10


def relu(x):
    return np.maximum(0.0, x)


def relu_grad(x):
    return (x > 0.0).astype(np.float32)


def forward(params, X):
    W1, b1, W2, b2, W3, b3 = params
    z1 = X @ W1 + b1
    a1 = relu(z1)
    z2 = a1 @ W2 + b2
    a2 = relu(z2) + a1  # Residual skip connection
    y = a2 @ W3 + b3
    cache = (X, z1, a1, z2, a2)
    return y, cache


def quantize_int8(mat: np.ndarray):
    max_abs = float(np.max(np.abs(mat)))
    scale = max_abs / 127.0 if max_abs > 1e-12 else 1.0
    q = np.clip(np.round(mat / scale), -127, 127).astype(np.int8)
    return q, np.float32(scale)


def dequantize_params(params):
    W1, b1, W2, b2, W3, b3 = params
    q1, s1 = quantize_int8(W1)
    q2, s2 = quantize_int8(W2)
    q3, s3 = quantize_int8(W3)
    return (
        q1.astype(np.float32) * s1,
        b1.astype(np.float32),
        q2.astype(np.float32) * s2,
        b2.astype(np.float32),
        q3.astype(np.float32) * s3,
        b3.astype(np.float32),
    ), [(q1, s1, b1), (q2, s2, b2), (q3, s3, b3)]


def evaluate_metrics(params, X, Y, oop_ev_true, ip_ev_true):
    pred, _ = forward(params, X)
    oop_mass = X[:, 6 : 6 + NUM_DECILES]
    ip_mass = X[:, 6 + NUM_DECILES : 6 + 2 * NUM_DECILES]

    oop_ev_pred = np.sum(oop_mass * pred[:, :NUM_DECILES], axis=1)
    ip_ev_pred = np.sum(ip_mass * pred[:, NUM_DECILES:], axis=1)

    # Zero-sum conservation projection (matches runtime inference exactly)
    total_pred = oop_ev_pred + ip_ev_pred
    shift = 0.5 * (1.0 - total_pred)
    oop_ev_proj = oop_ev_pred + shift
    ip_ev_proj = ip_ev_pred + shift

    ev_mae_pct_pot = float(
        0.5 * (np.mean(np.abs(oop_ev_proj - oop_ev_true)) + np.mean(np.abs(ip_ev_proj - ip_ev_true))) * 100.0
    )
    decile_mae_pct_pot = float(np.mean(np.abs(pred - Y)) * 100.0)
    ss_res = float(np.sum((oop_ev_proj - oop_ev_true) ** 2))
    ss_tot = float(np.sum((oop_ev_true - np.mean(oop_ev_true)) ** 2))
    r2 = 1.0 - ss_res / max(ss_tot, 1e-12)
    return ev_mae_pct_pot, decile_mae_pct_pot, r2


def main():
    t0 = time.time()
    with open(DATASET_PATH, "r", encoding="utf-8") as f:
        raw = json.load(f)
    samples = raw["samples"]
    n = len(samples)
    X = np.array([s["x"] for s in samples], dtype=np.float32)
    Y = np.array([s["y"] for s in samples], dtype=np.float32)
    oop_ev = np.array([s["oopEvPctPot"] for s in samples], dtype=np.float32)
    ip_ev = np.array([s["ipEvPctPot"] for s in samples], dtype=np.float32)

    rng = np.random.default_rng(42)
    perm = rng.permutation(n)
    split = int(n * 0.85)
    tr_idx, va_idx = perm[:split], perm[split:]

    X_tr, Y_tr, oop_tr, ip_tr = X[tr_idx], Y[tr_idx], oop_ev[tr_idx], ip_ev[tr_idx]
    X_va, Y_va, oop_va, ip_va = X[va_idx], Y[va_idx], oop_ev[va_idx], ip_ev[va_idx]

    # He initialization
    W1 = (rng.standard_normal((IN_DIM, H1_DIM)) * math.sqrt(2.0 / IN_DIM)).astype(np.float32)
    b1 = np.zeros((H1_DIM,), dtype=np.float32)
    W2 = (rng.standard_normal((H1_DIM, H2_DIM)) * math.sqrt(2.0 / H1_DIM)).astype(np.float32)
    b2 = np.zeros((H2_DIM,), dtype=np.float32)
    W3 = (rng.standard_normal((H2_DIM, OUT_DIM)) * math.sqrt(1.0 / H2_DIM)).astype(np.float32)
    b3 = np.full((OUT_DIM,), 0.5, dtype=np.float32)

    params = [W1, b1, W2, b2, W3, b3]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]

    epochs = 180
    batch_size = 128
    base_lr = 3.5e-3
    weight_decay = 1e-4
    step = 0
    best_val_ev_mae = 1e9
    best_params = [p.copy() for p in params]

    for epoch in range(1, epochs + 1):
        lr = base_lr * 0.5 * (1.0 + math.cos(math.pi * epoch / epochs))
        order = rng.permutation(len(X_tr))
        for start in range(0, len(X_tr), batch_size):
            idx = order[start : start + batch_size]
            xb, yb, ob, ib = X_tr[idx], Y_tr[idx], oop_tr[idx], ip_tr[idx]
            B = len(xb)

            pred, (xc, z1, a1, z2, a2) = forward(params, xb)
            oop_m = xb[:, 6 : 6 + NUM_DECILES]
            ip_m = xb[:, 6 + NUM_DECILES : 6 + 2 * NUM_DECILES]

            # Loss = decile MSE + 3.0 * range-level EV MSE
            diff_dec = (pred - yb) * (2.0 / (B * OUT_DIM))
            oop_pred = np.sum(oop_m * pred[:, :NUM_DECILES], axis=1)
            ip_pred = np.sum(ip_m * pred[:, NUM_DECILES:], axis=1)
            d_oop = (oop_pred - ob) * (6.0 / B)
            d_ip = (ip_pred - ib) * (6.0 / B)

            d_pred = diff_dec.copy()
            d_pred[:, :NUM_DECILES] += d_oop[:, None] * oop_m
            d_pred[:, NUM_DECILES:] += d_ip[:, None] * ip_m

            # Backprop
            gW3 = a2.T @ d_pred
            gb3 = np.sum(d_pred, axis=0)
            da2 = d_pred @ params[4].T
            dz2 = da2 * relu_grad(z2)
            gW2 = a1.T @ dz2
            gb2 = np.sum(dz2, axis=0)
            da1 = dz2 @ params[2].T + da2  # Residual skip gradient
            dz1 = da1 * relu_grad(z1)
            gW1 = xc.T @ dz1
            gb1 = np.sum(dz1, axis=0)

            grads = [gW1, gb1, gW2, gb2, gW3, gb3]
            step += 1
            bc1 = 1.0 - 0.9**step
            bc2 = 1.0 - 0.999**step

            for i in range(len(params)):
                g = grads[i]
                if params[i].ndim == 2:
                    params[i] *= 1.0 - lr * weight_decay
                m[i] = 0.9 * m[i] + 0.1 * g
                v[i] = 0.999 * v[i] + 0.001 * (g * g)
                m_hat = m[i] / bc1
                v_hat = v[i] / bc2
                params[i] -= lr * m_hat / (np.sqrt(v_hat) + 1e-8)

        if epoch % 15 == 0 or epoch == epochs:
            ev_mae, dec_mae, r2 = evaluate_metrics(params, X_va, Y_va, oop_va, ip_va)
            if ev_mae < best_val_ev_mae:
                best_val_ev_mae = ev_mae
                best_params = [p.copy() for p in params]
            if epoch % 45 == 0 or epoch == epochs:
                print(
                    f"Epoch {epoch:3d}/{epochs} | valEvMAE={ev_mae:.2f}% pot | valDecileMAE={dec_mae:.2f}% pot | R2={r2:.4f}"
                )

    fp32_ev_mae, fp32_dec_mae, fp32_r2 = evaluate_metrics(best_params, X_va, Y_va, oop_va, ip_va)
    q_params, layers = dequantize_params(best_params)
    q_ev_mae, q_dec_mae, q_r2 = evaluate_metrics(q_params, X_va, Y_va, oop_va, ip_va)

    os.makedirs(OUT_DIR, exist_ok=True)
    # Binary format (little-endian):
    # Magic "RCFV" (4B) | version u32 (1) | in_dim u32 | h1_dim u32 | h2_dim u32 | out_dim u32
    # For each layer (W1, W2, W3): scale f32 | bias f32[out] | weights int8[in * out]
    with open(BIN_PATH, "wb") as bf:
        bf.write(b"RCFV")
        bf.write(struct.pack("<IIIII", 1, IN_DIM, H1_DIM, H2_DIM, OUT_DIM))
        for q_w, scale, bias in layers:
            bf.write(struct.pack("<f", float(scale)))
            bf.write(bias.astype("<f4").tobytes())
            bf.write(q_w.astype("i1").tobytes())

    byte_len = os.path.getsize(BIN_PATH)
    param_count = sum(int(p.size) for p in best_params)
    meta = {
        "schemaVersion": 1,
        "modelId": "cfv-leaf-net-v1",
        "architecture": f"ResMLP({IN_DIM}->{H1_DIM}->{H2_DIM}->{OUT_DIM})",
        "quantization": "int8-per-layer-scale",
        "paramCount": param_count,
        "byteLength": byte_len,
        "trainSamples": int(len(X_tr)),
        "valSamples": int(len(X_va)),
        "fp32ValEvMaePctPot": round(fp32_ev_mae, 3),
        "quantizedValEvMaePctPot": round(q_ev_mae, 3),
        "quantizedValDecileMaePctPot": round(q_dec_mae, 3),
        "quantizedValR2": round(q_r2, 4),
        "trainElapsedSec": round(time.time() - t0, 2),
    }
    with open(META_PATH, "w", encoding="utf-8") as mf:
        json.dump(meta, mf, indent=2)

    print(
        f"Exported {BIN_PATH} ({byte_len} bytes, {param_count} params) | "
        f"Quantized held-out EV MAE = {q_ev_mae:.2f}% pot (R2 = {q_r2:.4f})"
    )


if __name__ == "__main__":
    main()
