import { HOLDEM_DECK } from '../../engine-api';

/**
 * Shareable solver spot codes (`RL1:` + base64 JSON). A code comes from
 * another person, so decoding treats it as untrusted: cards must be real and
 * distinct, the board must fit the street, numbers stay inside the editor's
 * limits and range text is length-capped.
 */
export const SPOT_CODE_PREFIX = 'RL1:';

export type SolverStreet = 'flop' | 'turn' | 'river';

export interface SpotCodePayload {
  readonly street: SolverStreet;
  readonly board: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly oopRange: string;
  readonly ipRange: string;
}

/** Same bounds as the pot and stack steppers in the solver editor. */
export const SPOT_CODE_LIMITS = {
  minBb: 1,
  maxBb: 500,
  maxRangeChars: 2000,
  maxCodeChars: 12000,
} as const;

const BOARD_LENGTH: Record<SolverStreet, number> = { flop: 3, turn: 4, river: 5 };
const DECK = new Set<string>(HOLDEM_DECK);

export type SpotCodeError = 'not_a_spot_code' | 'unreadable' | 'bad_board' | 'bad_numbers' | 'bad_ranges';

function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function encodeSpotCode(spot: SpotCodePayload): string {
  const payload = {
    s: spot.street,
    b: [...spot.board],
    p: spot.potBb,
    k: spot.effectiveStackBb,
    o: spot.oopRange,
    i: spot.ipRange,
  };
  return `${SPOT_CODE_PREFIX}${toBase64Utf8(JSON.stringify(payload))}`;
}

export function isValidBoard(board: readonly unknown[], street: SolverStreet): board is readonly string[] {
  if (board.length !== BOARD_LENGTH[street]) return false;
  const seen = new Set<string>();
  for (const card of board) {
    if (typeof card !== 'string' || !DECK.has(card) || seen.has(card)) return false;
    seen.add(card);
  }
  return true;
}

function inBbRange(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= SPOT_CODE_LIMITS.minBb && v <= SPOT_CODE_LIMITS.maxBb;
}

function validRange(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= SPOT_CODE_LIMITS.maxRangeChars;
}

export function decodeSpotCode(
  raw: string,
): { readonly ok: true; readonly spot: SpotCodePayload } | { readonly ok: false; readonly error: SpotCodeError } {
  const code = raw.trim();
  if (!code.startsWith(SPOT_CODE_PREFIX) || code.length > SPOT_CODE_LIMITS.maxCodeChars) {
    return { ok: false, error: 'not_a_spot_code' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Utf8(code.slice(SPOT_CODE_PREFIX.length)));
  } catch {
    return { ok: false, error: 'unreadable' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'unreadable' };
  }
  const obj = parsed as Record<string, unknown>;
  const street = obj.s;
  if (street !== 'flop' && street !== 'turn' && street !== 'river') return { ok: false, error: 'bad_board' };
  if (!Array.isArray(obj.b) || !isValidBoard(obj.b, street)) return { ok: false, error: 'bad_board' };
  if (!inBbRange(obj.p) || !inBbRange(obj.k)) return { ok: false, error: 'bad_numbers' };
  if (!validRange(obj.o) || !validRange(obj.i)) return { ok: false, error: 'bad_ranges' };
  return {
    ok: true,
    spot: {
      street,
      board: [...obj.b],
      potBb: obj.p,
      effectiveStackBb: obj.k,
      oopRange: obj.o,
      ipRange: obj.i,
    },
  };
}
