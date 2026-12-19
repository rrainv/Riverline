import { HOME_GAME_CURRENCY_PRESETS } from '../../engine-api';
import { validateSavedHandPayload, type NightSessionRecord, type SavedHandRecord } from '../storage';

export const NIGHT_PACK_SCHEMA_VERSION = 'riverline-night-pack/v1';

export interface NightPackPayload {
  readonly schemaVersion: typeof NIGHT_PACK_SCHEMA_VERSION;
  readonly exportedAt: string;
  readonly session: NightSessionRecord['session'];
  readonly transactions: NightSessionRecord['transactions'];
  readonly linkedHands: NightSessionRecord['linkedHands'];
  readonly sessionNote?: string;
  readonly hands: readonly SavedHandRecord[];
}

export function buildNightPackJson(
  night: NightSessionRecord,
  savedHandsById: Readonly<Record<string, SavedHandRecord>>,
): { readonly filename: string; readonly json: string } {
  const hands: SavedHandRecord[] = [];
  for (const ref of night.linkedHands) {
    const rec = savedHandsById[ref.handObjectId];
    if (rec) hands.push(rec);
  }
  const payload: NightPackPayload = {
    schemaVersion: NIGHT_PACK_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    session: night.session,
    transactions: night.transactions,
    linkedHands: night.linkedHands,
    ...(night.sessionNote ? { sessionNote: night.sessionNote } : {}),
    hands,
  };
  const safeSlug = night.session.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'night';
  return {
    filename: `riverline-${safeSlug}.night.json`,
    json: JSON.stringify(payload, null, 2),
  };
}

/** Upper bounds that keep a hostile or corrupt pack from flooding local storage. */
const MAX_PARTICIPANTS = 24;
const MAX_TRANSACTIONS = 5000;
const MAX_HANDS = 1000;
const MAX_ID = 240;
const MAX_TITLE = 160;
const MAX_NOTE = 4000;

export type NightPackError =
  | 'invalid_json'
  | 'invalid_pack'
  | 'unsupported_schema_version'
  | 'invalid_pack_fields'
  | 'invalid_participants'
  | 'invalid_currency'
  | 'invalid_transactions'
  | 'invalid_hands'
  | 'too_large';

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isId(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_ID;
}

function validParticipants(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PARTICIPANTS) return false;
  const ids = new Set<string>();
  for (const p of raw) {
    if (!isObj(p) || !isId(p.playerId) || ids.has(p.playerId)) return false;
    if (typeof p.displayName !== 'string' || !p.displayName.trim() || p.displayName.length > MAX_TITLE) return false;
    if (!Number.isSafeInteger(p.seatNumber) || (p.seatNumber as number) < 0) return false;
    if (p.status !== 'active' && p.status !== 'cashed_out') return false;
    ids.add(p.playerId);
  }
  return true;
}

function validCurrency(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const preset = HOME_GAME_CURRENCY_PRESETS[raw.unitPreset as keyof typeof HOME_GAME_CURRENCY_PRESETS];
  return preset !== undefined && raw.code === preset.code && raw.minorUnit === preset.minorUnit;
}

/** Shape only; ledger rules (amounts, corrections, ownership) are checked by the engine on import. */
function validTransactions(raw: unknown, playerIds: ReadonlySet<string>): boolean {
  if (!Array.isArray(raw) || raw.length > MAX_TRANSACTIONS) return false;
  const ids = new Set<string>();
  for (const tx of raw) {
    if (!isObj(tx) || !isId(tx.transactionId) || ids.has(tx.transactionId)) return false;
    if (!isId(tx.playerId) || !playerIds.has(tx.playerId)) return false;
    if (!Number.isSafeInteger(tx.amountMinor) || (tx.amountMinor as number) < 1) return false;
    if (!isId(tx.createdAt)) return false;
    if (tx.note !== null && tx.note !== undefined && (typeof tx.note !== 'string' || tx.note.length > MAX_NOTE)) {
      return false;
    }
    for (const ref of [tx.correctionOfTransactionId, tx.replacementOfTransactionId]) {
      // A reference may only point at an earlier entry of this same pack.
      if (ref !== null && ref !== undefined && (!isId(ref) || !ids.has(ref))) return false;
    }
    ids.add(tx.transactionId);
  }
  return true;
}

function validHands(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length > MAX_HANDS) return false;
  return raw.every((h) => isObj(h) && validateSavedHandPayload(h.payload));
}

export function parseNightPackJson(
  raw: string,
): { readonly ok: true; readonly pack: NightPackPayload } | { readonly ok: false; readonly error: NightPackError } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  if (!isObj(parsed)) {
    return { ok: false, error: 'invalid_pack' };
  }
  const obj = parsed;
  if (obj.schemaVersion !== NIGHT_PACK_SCHEMA_VERSION) {
    return { ok: false, error: 'unsupported_schema_version' };
  }
  const session = obj.session;
  if (
    !isObj(session) ||
    !isId(session.sessionId) ||
    typeof session.title !== 'string' ||
    session.title.length > MAX_TITLE ||
    !Array.isArray(obj.transactions) ||
    !Array.isArray(obj.linkedHands) ||
    !Array.isArray(obj.hands) ||
    (obj.sessionNote !== undefined && (typeof obj.sessionNote !== 'string' || obj.sessionNote.length > MAX_NOTE))
  ) {
    return { ok: false, error: 'invalid_pack_fields' };
  }
  if (obj.transactions.length > MAX_TRANSACTIONS || obj.hands.length > MAX_HANDS) {
    return { ok: false, error: 'too_large' };
  }
  if (!validParticipants(session.participants)) return { ok: false, error: 'invalid_participants' };
  if (!validCurrency(session.currency)) return { ok: false, error: 'invalid_currency' };
  const playerIds = new Set((session.participants as { playerId: string }[]).map((p) => p.playerId));
  if (!validTransactions(obj.transactions, playerIds)) return { ok: false, error: 'invalid_transactions' };
  if (!validHands(obj.hands)) return { ok: false, error: 'invalid_hands' };
  return { ok: true, pack: obj as unknown as NightPackPayload };
}
