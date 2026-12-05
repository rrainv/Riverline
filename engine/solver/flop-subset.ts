import { deepFreeze } from '../freeze';

export interface CanonicalFlopSpec {
  readonly id: string;
  readonly cards: readonly [string, string, string];
  readonly textureTag:
    | 'ace_high_dry'
    | 'king_high_two_tone'
    | 'queen_high_rainbow'
    | 'monotone_broadway'
    | 'paired_high'
    | 'paired_low'
    | 'connected_mid'
    | 'low_connected'
    | 'two_tone_mid'
    | 'dry_jack_high'
    | 'wheel_low'
    | 'broadway_wet';
}

export const CANONICAL_12_FLOPS: readonly CanonicalFlopSpec[] = Object.freeze([
  deepFreeze<CanonicalFlopSpec>({ id: 'A72r', cards: ['As', '7d', '2c'], textureTag: 'ace_high_dry' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'K83tt', cards: ['Kh', '8h', '3c'], textureTag: 'king_high_two_tone' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'Q72r', cards: ['Qd', '7s', '2h'], textureTag: 'queen_high_rainbow' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'KJTm', cards: ['Ks', 'Js', 'Ts'], textureTag: 'monotone_broadway' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'KK4r', cards: ['Kh', 'Kd', '4c'], textureTag: 'paired_high' }),
  deepFreeze<CanonicalFlopSpec>({ id: '662tt', cards: ['6s', '6c', '2s'], textureTag: 'paired_low' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'T97tt', cards: ['Th', '9h', '7d'], textureTag: 'connected_mid' }),
  deepFreeze<CanonicalFlopSpec>({ id: '764tt', cards: ['7c', '6c', '4d'], textureTag: 'low_connected' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'J85tt', cards: ['Jd', '8d', '5s'], textureTag: 'two_tone_mid' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'J42r', cards: ['Js', '4d', '2c'], textureTag: 'dry_jack_high' }),
  deepFreeze<CanonicalFlopSpec>({ id: '542r', cards: ['5h', '4d', '2s'], textureTag: 'wheel_low' }),
  deepFreeze<CanonicalFlopSpec>({ id: 'QJTtt', cards: ['Qc', 'Jc', 'Td'], textureTag: 'broadway_wet' }),
]);

export interface QuantizedFlopActionEntry {
  readonly label: string;
  /** Quantized uint8 frequency (0..255 maps to 0%..100%). */
  readonly qFreq: number;
}

export interface QuantizedFlopPackRow {
  readonly flopId: string;
  readonly cards: readonly [string, string, string];
  readonly textureTag: CanonicalFlopSpec['textureTag'];
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly exploitabilityPctPot: number;
  readonly oopActions: readonly QuantizedFlopActionEntry[];
}

export type FlopPackGeometryId =
  | 'btn_vs_bb_srp_100bb'
  | 'tourney_btn_vs_bb_25bb_bba'
  | 'co_vs_btn_3bp_40bb'
  | 'tourney_sb_vs_bb_20bb_bba'
  | 'btn_vs_bb_3bp_100bb'
  | 'utg_vs_bb_srp_100bb';

export interface QuantizedFlopGeometryPack {
  readonly geometryId: FlopPackGeometryId;
  readonly label: string;
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly abstractionLabel: string;
  readonly provenanceId: 'flop-subset-12-dcfr-v1';
  readonly flops: readonly QuantizedFlopPackRow[];
}

export interface QuantizedFlopSubsetBundle {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly provenanceId: 'flop-subset-12-dcfr-v1';
  readonly geometries: readonly QuantizedFlopGeometryPack[];
}

export function decodeQuantizedFreqPct(qFreq: number): number {
  const clamped = Math.max(0, Math.min(255, Math.round(qFreq)));
  return Math.round((clamped / 255) * 1000) / 10;
}
