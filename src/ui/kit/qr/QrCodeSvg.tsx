/**
 * Zero-dependency offline QR Code (Byte mode, ECC Level L, Versions 1..4 up to 78 bytes).
 * Pure deterministic GF(256) Reed-Solomon encoder rendering a crisp SVG for LAN Companion URLs.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ res[0]!;
    for (let i = 0; i < ecCount - 1; i += 1) {
      res[i] = res[i + 1]! ^ gfMul(gen[i + 1]!, factor);
    }
    res[ecCount - 1] = gfMul(gen[ecCount]!, factor);
  }
  return res;
}

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecCodewords: number;
  readonly align: readonly number[];
}

const SPECS: readonly QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
];

export function encodeQrMatrix(text: string): { readonly size: number; readonly modules: readonly boolean[] } | null {
  const bytes = new TextEncoder().encode(text);
  const spec = SPECS.find((s) => bytes.length + 2 <= s.dataCodewords);
  if (!spec) return null;

  // Build bit stream: 0100 (Byte mode) + 8-bit length + bytes + terminator + pad
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) v = (v << 1) | bits[i * 8 + b]!;
    data[i] = v;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i += 1, p = (p + 1) & 1) {
    data[i] = pads[p]!;
  }

  const ec = rsEncode(data, spec.ecCodewords);
  const allCodewords = new Uint8Array(data.length + ec.length);
  allCodewords.set(data, 0);
  allCodewords.set(ec, data.length);

  const n = spec.size;
  const grid = new Int8Array(n * n).fill(-1); // -1 unset, 0 white, 1 black
  const reserved = new Uint8Array(n * n);

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r * n + c] = val ? 1 : 0;
    reserved[r * n + c] = 1;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const black =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFixed(r0 + dr, c0 + dc, black);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i += 1) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }
  // Dark module
  setFixed(n - 8, 8, true);

  // Alignment pattern for versions 2..4
  if (spec.align.length === 2) {
    const cr = spec.align[1]!;
    const cc = spec.align[1]!;
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const black = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setFixed(cr + dr, cc + dc, black);
      }
    }
  }

  // Reserve format info bits (will write mask 0, ECC L = 01 -> 15-bit BCH 0x77c4)
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      reserved[8 * n + i] = 1;
      reserved[i * n + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8 * n + (n - 1 - i)] = 1;
    if (i < 7) reserved[(n - 1 - i) * n + 8] = 1;
  }

  // Place data bits in zig-zag columns with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < n; step += 1) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = col - dx;
        if (reserved[r * n + c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (allCodewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        if ((r + c) % 2 === 0) bit ^= 1;
        grid[r * n + c] = bit;
      }
    }
    upward = !upward;
  }

  // Write format info for ECC L (01) + Mask 0 (000) -> 0b111011111000100 (0x77c4)
  const fmt = 0x77c4;
  for (let i = 0; i < 15; i += 1) {
    const bit = ((fmt >>> i) & 1) === 1;
    // Copy 1
    if (i < 6) grid[i * n + 8] = bit ? 1 : 0;
    else if (i < 8) grid[(i + 1) * n + 8] = bit ? 1 : 0;
    else grid[(n - 15 + i) * n + 8] = bit ? 1 : 0;
    // Copy 2
    if (i < 8) grid[8 * n + (n - 1 - i)] = bit ? 1 : 0;
    else if (i < 9) grid[8 * n + (15 - i)] = bit ? 1 : 0;
    else grid[8 * n + (14 - i)] = bit ? 1 : 0;
  }

  const modules: boolean[] = Array.from(grid, (v) => v === 1);
  return { size: n, modules };
}

export function QrCodeSvg({
  value,
  size = 112,
  ariaLabel,
}: {
  readonly value: string;
  readonly size?: number;
  readonly ariaLabel?: string;
}) {
  const qr = encodeQrMatrix(value);
  if (!qr) return null;
  const quiet = 2;
  const viewSize = qr.size + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < qr.size; r += 1) {
    for (let c = 0; c < qr.size; c += 1) {
      if (qr.modules[r * qr.size + c]) {
        rects.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
      }
    }
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      role="img"
      aria-label={ariaLabel ?? value}
      shape-rendering="crispEdges"
      style={{
        borderRadius: 'var(--radius-s)',
        background: 'var(--card-face)',
        color: 'var(--card-ink)',
        display: 'block',
        flexShrink: 0,
      }}
    >
      <path d={rects.join('')} fill="currentColor" />
    </svg>
  );
}
