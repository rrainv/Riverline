#!/usr/bin/env python3
"""
Packs a trained ONNX model into an AES-256-GCM authenticated `.rlm` (Riverline Model)
blob so weights decrypt strictly in RAM inside Riverline Desktop (`src-tauri/src/onnx_slot.rs`).

Usage:
  python tools/pack_model.py --generate-key
  set RIVERLINE_MODEL_KEY_HEX=<64-hex-chars>
  python tools/pack_model.py --in models/turn_mlp_v1.onnx --out models/turn_mlp_v1.rlm
"""
from __future__ import annotations

import argparse
import os
import secrets
import sys
from pathlib import Path

RLM_MAGIC = b"RLM1"


def main() -> int:
    parser = argparse.ArgumentParser(description="Pack ONNX weights into encrypted .rlm blob")
    parser.add_argument("--generate-key", action="store_true", help="Print a fresh 256-bit hex key")
    parser.add_argument("--in", dest="inp", type=str, help="Input plaintext .onnx file")
    parser.add_argument("--out", dest="out", type=str, help="Output encrypted .rlm file")
    args = parser.parse_args()

    if args.generate_key:
        print(secrets.token_hex(32))
        return 0

    if not args.inp or not args.out:
        parser.error("Provide --in and --out (or --generate-key)")

    key_hex = os.environ.get("RIVERLINE_MODEL_KEY_HEX", "").strip()
    if len(key_hex) != 64:
        print("ERROR: Set RIVERLINE_MODEL_KEY_HEX to a 64-character hex string (32 bytes).", file=sys.stderr)
        return 1

    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        print("ERROR: Install cryptography first: pip install cryptography", file=sys.stderr)
        return 1

    key = bytes.fromhex(key_hex)
    nonce = secrets.token_bytes(12)
    plaintext = Path(args.inp).read_bytes()
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, None)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(RLM_MAGIC + nonce + ciphertext)
    print(f"Packed {len(plaintext):,} bytes -> {out_path} ({len(RLM_MAGIC) + len(nonce) + len(ciphertext):,} bytes, AES-256-GCM)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
