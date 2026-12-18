#!/usr/bin/env python3
"""
Packs a trained ONNX model into an AES-256-GCM authenticated `.rlm` (Riverline Model) blob so the
weights decrypt in RAM inside Riverline Desktop (`src-tauri/src/onnx_slot.rs`).

Two container formats:
  RLM1  magic + nonce(12) + ciphertext+tag           (no metadata; legacy)
  RLM2  magic + u32 LE meta_len + meta JSON + nonce(12) + ciphertext+tag
        The magic, length and metadata are authenticated as AAD: edited metadata fails to open.
        Pass `--manifest <model>.manifest.json` (written by `export_turn_onnx.py`) to get RLM2.

Note: a decryption key that ships on the user's machine only obscures the weights. GCM gives
integrity (tamper detection), not licensing enforcement.

Usage:
  python tools/pack_model.py --generate-key
  set RIVERLINE_MODEL_KEY_HEX=<64-hex-chars>
  python tools/pack_model.py --in models/turn_mlp.onnx --manifest models/turn_mlp.manifest.json --out models/turn_mlp.rlm
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import struct
import sys
from pathlib import Path

RLM1_MAGIC = b"RLM1"
RLM2_MAGIC = b"RLM2"
MAX_METADATA_BYTES = 64 * 1024
REQUIRED_META = (
    "schema", "abstraction", "featureLayout", "rakeFree", "trainedSprMin", "trainedSprMax",
    "trainedPotMin", "trainedPotMax", "trainSpots", "labelIters",
)


def build_rlm(plaintext: bytes, key: bytes, nonce: bytes, manifest: dict | None) -> bytes:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    if manifest is None:
        return RLM1_MAGIC + nonce + AESGCM(key).encrypt(nonce, plaintext, None)
    missing = [k for k in REQUIRED_META if k not in manifest]
    if missing:
        raise ValueError(f"manifest is missing required fields: {missing}")
    meta = json.dumps(manifest, separators=(",", ":"), sort_keys=True).encode("utf-8")
    if not 0 < len(meta) <= MAX_METADATA_BYTES:
        raise ValueError("manifest JSON is empty or too large")
    head = RLM2_MAGIC + struct.pack("<I", len(meta)) + meta
    return head + nonce + AESGCM(key).encrypt(nonce, plaintext, head)


def main() -> int:
    parser = argparse.ArgumentParser(description="Pack ONNX weights into encrypted .rlm blob")
    parser.add_argument("--generate-key", action="store_true", help="Print a fresh 256-bit hex key")
    parser.add_argument("--in", dest="inp", type=str, help="Input plaintext .onnx file")
    parser.add_argument("--out", dest="out", type=str, help="Output encrypted .rlm file")
    parser.add_argument("--manifest", type=str, default=None, help="Model manifest JSON (makes an RLM2 file)")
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
        import cryptography  # noqa: F401
    except ImportError:
        print("ERROR: Install cryptography first: pip install cryptography", file=sys.stderr)
        return 1

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8")) if args.manifest else None
    if manifest is None:
        print("WARNING: no --manifest given; writing RLM1 without metadata (coverage cannot be checked at load).", file=sys.stderr)

    key = bytes.fromhex(key_hex)
    nonce = secrets.token_bytes(12)
    plaintext = Path(args.inp).read_bytes()
    blob = build_rlm(plaintext, key, nonce, manifest)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(blob)
    kind = "RLM2" if manifest is not None else "RLM1"
    print(f"Packed {len(plaintext):,} bytes -> {out_path} ({len(blob):,} bytes, {kind}, AES-256-GCM)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
