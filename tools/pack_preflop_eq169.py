#!/usr/bin/env python3
"""Pack tools/data/preflop-equity-169x169.json into a compact binary table for riverline-solver.

Binary layout (little-endian, 86,190 bytes total):
  - 14,365 x f32: upper-triangle equity e[i][j] for 0 <= i <= j < 169
  - 14,365 x u16: upper-triangle disjoint combo pair count p[i][j] for 0 <= i <= j < 169
"""

import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "data" / "preflop-equity-169x169.json"
OUT = ROOT / "crates" / "riverline-solver" / "src" / "data" / "preflop_eq_169.bin"


def main() -> None:
    data = json.loads(SRC.read_text(encoding="utf-8"))
    classes = data["handClasses"]
    assert len(classes) == 169, f"Expected 169 classes, got {len(classes)}"
    upper_eq = data["upperEquity"]
    upper_pairs = data["upperDisjointPairs"]

    eqs: list[float] = []
    pairs: list[int] = []
    for i in range(169):
        row_eq = upper_eq[i]
        row_p = upper_pairs[i]
        assert len(row_eq) == 169 - i
        assert len(row_p) == 169 - i
        for k in range(169 - i):
            e = float(row_eq[k])
            p = int(row_p[k])
            assert 0.0 <= e <= 1.0
            assert 0 <= p <= 65535
            eqs.append(e)
            pairs.append(p)

    assert len(eqs) == 169 * 170 // 2
    OUT.parent.mkdir(parents=True, exist_ok=True)
    blob = struct.pack(f"<{len(eqs)}f", *eqs) + struct.pack(f"<{len(pairs)}H", *pairs)
    OUT.write_bytes(blob)
    print(f"Wrote {OUT} ({len(blob):,} bytes, {len(eqs)} upper-triangle entries)")


if __name__ == "__main__":
    main()
