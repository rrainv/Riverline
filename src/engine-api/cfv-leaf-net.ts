import {
  CFV_FEATURE_DIM,
  CFV_NUM_DECILES,
  CFV_OUTPUT_DIM,
  extractCfvLeafFeatures,
  type CfvLeafFeatureInput,
} from '../../engine';

export interface CfvLeafNetLayer {
  readonly inDim: number;
  readonly outDim: number;
  readonly weights: Float32Array;
  readonly bias: Float32Array;
}

export interface CfvLeafNetModel {
  readonly version: number;
  readonly inDim: number;
  readonly h1Dim: number;
  readonly h2Dim: number;
  readonly outDim: number;
  readonly l1: CfvLeafNetLayer;
  readonly l2: CfvLeafNetLayer;
  readonly l3: CfvLeafNetLayer;
}

export interface CfvLeafPrediction {
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly oopDecileEvBb: Float32Array;
  readonly ipDecileEvBb: Float32Array;
  readonly oopComboEvBb: Float32Array;
  readonly ipComboEvBb: Float32Array;
}

let cachedModel: CfvLeafNetModel | null = null;
let loadingPromise: Promise<CfvLeafNetModel | null> | null = null;

/**
 * Parses Riverline's compact "RCFV" v1 int8-quantized binary format.
 * Layout: "RCFV" (4B) | version u32 | inDim u32 | h1Dim u32 | h2Dim u32 | outDim u32
 * followed by 3 layers: [scale f32 | bias f32[out] | weights int8[in * out]].
 */
export function parseCfvLeafNetBinary(buffer: ArrayBuffer): CfvLeafNetModel {
  const view = new DataView(buffer);
  const magic =
    String.fromCharCode(view.getUint8(0)) +
    String.fromCharCode(view.getUint8(1)) +
    String.fromCharCode(view.getUint8(2)) +
    String.fromCharCode(view.getUint8(3));
  if (magic !== 'RCFV') {
    throw new Error(`Invalid CFV leaf model magic: ${magic}`);
  }
  const version = view.getUint32(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported CFV leaf model version: ${version}`);
  }
  const inDim = view.getUint32(8, true);
  const h1Dim = view.getUint32(12, true);
  const h2Dim = view.getUint32(16, true);
  const outDim = view.getUint32(20, true);
  if (inDim !== CFV_FEATURE_DIM || outDim !== CFV_OUTPUT_DIM) {
    throw new Error(`Unexpected CFV model dims: ${inDim} -> ${outDim}`);
  }

  let offset = 24;
  const readLayer = (iDim: number, oDim: number): CfvLeafNetLayer => {
    const scale = view.getFloat32(offset, true);
    offset += 4;
    const bias = new Float32Array(oDim);
    for (let o = 0; o < oDim; o += 1) {
      bias[o] = view.getFloat32(offset, true);
      offset += 4;
    }
    const wLen = iDim * oDim;
    const weights = new Float32Array(wLen);
    for (let k = 0; k < wLen; k += 1) {
      weights[k] = view.getInt8(offset + k) * scale;
    }
    offset += wLen;
    return { inDim: iDim, outDim: oDim, weights, bias };
  };

  const l1 = readLayer(inDim, h1Dim);
  const l2 = readLayer(h1Dim, h2Dim);
  const l3 = readLayer(h2Dim, outDim);

  const model: CfvLeafNetModel = { version, inDim, h1Dim, h2Dim, outDim, l1, l2, l3 };
  cachedModel = model;
  return model;
}

export async function loadCfvLeafNet(
  url = '/assets/models/cfv-leaf-v1.bin',
): Promise<CfvLeafNetModel | null> {
  if (cachedModel) return cachedModel;
  if (loadingPromise) return loadingPromise;
  if (typeof fetch !== 'function') return null;
  loadingPromise = (async () => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      return parseCfvLeafNetBinary(buf);
    } catch {
      return null;
    }
  })();
  return loadingPromise;
}

export function getCachedCfvLeafNet(): CfvLeafNetModel | null {
  return cachedModel;
}

/**
 * Runs zero-dependency ResMLP(26 -> 64 -> 64 -> 20) forward inference (< 0.05 ms)
 * with exact zero-sum conservation projection (`oopEvBb + ipEvBb === potBb`).
 */
export function predictCfvLeaf(
  model: CfvLeafNetModel,
  input: CfvLeafFeatureInput,
): CfvLeafPrediction {
  const { features, oopDecileMass, ipDecileMass, comboDecile } = extractCfvLeafFeatures(input);
  const { h1Dim, h2Dim, outDim, l1, l2, l3 } = model;

  // Layer 1: ReLU(x @ W1 + b1)
  const a1 = new Float32Array(h1Dim);
  for (let o = 0; o < h1Dim; o += 1) {
    let acc = l1.bias[o]!;
    for (let i = 0; i < l1.inDim; i += 1) {
      acc += features[i]! * l1.weights[i * h1Dim + o]!;
    }
    a1[o] = acc > 0 ? acc : 0;
  }

  // Layer 2: ReLU(a1 @ W2 + b2) + a1 (residual skip)
  const a2 = new Float32Array(h2Dim);
  for (let o = 0; o < h2Dim; o += 1) {
    let acc = l2.bias[o]!;
    for (let i = 0; i < h1Dim; i += 1) {
      acc += a1[i]! * l2.weights[i * h2Dim + o]!;
    }
    a2[o] = (acc > 0 ? acc : 0) + a1[o]!;
  }

  // Layer 3: linear output (20 decile EVs / pot)
  const rawOut = new Float32Array(outDim);
  for (let o = 0; o < outDim; o += 1) {
    let acc = l3.bias[o]!;
    for (let i = 0; i < h2Dim; i += 1) {
      acc += a2[i]! * l3.weights[i * outDim + o]!;
    }
    rawOut[o] = acc;
  }

  let oopEvPct = 0;
  let ipEvPct = 0;
  for (let d = 0; d < CFV_NUM_DECILES; d += 1) {
    oopEvPct += oopDecileMass[d]! * rawOut[d]!;
    ipEvPct += ipDecileMass[d]! * rawOut[CFV_NUM_DECILES + d]!;
  }

  // Enforce exact zero-sum chip conservation: oopEvPct + ipEvPct === 1.0
  const shift = 0.5 * (1.0 - (oopEvPct + ipEvPct));
  const potBb = Math.max(0.5, input.potBb);

  const oopDecileEvBb = new Float32Array(CFV_NUM_DECILES);
  const ipDecileEvBb = new Float32Array(CFV_NUM_DECILES);
  let oopEvBb = 0;
  let ipEvBb = 0;
  for (let d = 0; d < CFV_NUM_DECILES; d += 1) {
    const oEv = (rawOut[d]! + shift) * potBb;
    const iEv = (rawOut[CFV_NUM_DECILES + d]! + shift) * potBb;
    oopDecileEvBb[d] = oEv;
    ipDecileEvBb[d] = iEv;
    oopEvBb += oopDecileMass[d]! * oEv;
    ipEvBb += ipDecileMass[d]! * iEv;
  }

  const n = input.scores.length;
  const oopComboEvBb = new Float32Array(n);
  const ipComboEvBb = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const dec = comboDecile[i]!;
    oopComboEvBb[i] = oopDecileEvBb[dec]!;
    ipComboEvBb[i] = ipDecileEvBb[dec]!;
  }

  return {
    oopEvBb,
    ipEvBb,
    oopDecileEvBb,
    ipDecileEvBb,
    oopComboEvBb,
    ipComboEvBb,
  };
}
