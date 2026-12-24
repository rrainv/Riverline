import type { MessageKey } from '../../i18n/types';
import { cardsWithoutSuits, HOLDING } from './cardWords';
import { LEADS, plainWordsToShorthand } from './plainWords';

/**
 * Single action-line shorthand parser & validator shared by Hand Recorder (`TokenInput`)
 * and storage replay helpers. Zero UI or theme dependencies.
 */

export type ActionShorthandErrorCode =
  | 'empty_token'
  | 'invalid_amount'
  | 'invalid_card'
  | 'duplicate_card'
  | 'missing_suits'
  | 'invalid_token';

export type ParsedShorthandToken =
  | { readonly ok: true; readonly kind: 'fold'; readonly canonical: 'f' }
  | { readonly ok: true; readonly kind: 'fold_rest'; readonly canonical: 'f*' }
  | { readonly ok: true; readonly kind: 'hero_seat'; readonly position: string; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'check'; readonly canonical: 'x' }
  | { readonly ok: true; readonly kind: 'call'; readonly canonical: 'c' }
  | { readonly ok: true; readonly kind: 'all_in'; readonly canonical: 'allin' }
  | {
      readonly ok: true;
      readonly kind: 'bet' | 'raise';
      readonly amountMilliBb: number;
      readonly approximate: boolean;
      /** Said in big blinds in a line that also names the stakes. */
      readonly inBigBlinds?: true;
      readonly canonical: string;
    }
  | { readonly ok: true; readonly kind: 'both'; readonly action: 'fold' | 'check' | 'call'; readonly canonical: string }
  /** Several named seats doing the same thing, in any order: "sb&bb=c". */
  | { readonly ok: true; readonly kind: 'together'; readonly positions: readonly string[]; readonly action: 'f' | 'x' | 'c'; readonly canonical: string }
  /** The end of a line still being typed: "I have", "sb and". */
  | { readonly ok: true; readonly kind: 'lead'; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'stakes'; readonly smallBlind: number; readonly bigBlind: number; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'bet_share'; readonly share: number; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'raise_times'; readonly times: number; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'street_sep'; readonly canonical: '/' }
  | { readonly ok: true; readonly kind: 'position'; readonly position: string; readonly canonical: string }
  | { readonly ok: true; readonly kind: 'board_cards'; readonly cards: readonly string[]; readonly canonical: string };

export interface ParsedShorthandTokenError {
  readonly ok: false;
  readonly errorCode: ActionShorthandErrorCode;
  readonly detail: string;
}

export type ParsedShorthandTokenResult = ParsedShorthandToken | ParsedShorthandTokenError;

const POSITION_CANONICAL: Readonly<Record<string, string>> = {
  utg: 'UTG',
  'utg+1': 'UTG+1',
  mp: 'MP',
  lj: 'LJ',
  hj: 'HJ',
  co: 'CO',
  btn: 'BTN',
  sb: 'SB',
  bb: 'BB',
};

const RANKS_SET = new Set(['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']);
const SUITS_SET = new Set(['s', 'h', 'd', 'c']);
const SUIT_GLYPHS: Readonly<Record<string, string>> = {
  '♠': 's',
  '♥': 'h',
  '♦': 'd',
  '♣': 'c',
};

function normalizeTokenText(raw: string): string {
  let out = raw.trim();
  for (const [glyph, ascii] of Object.entries(SUIT_GLYPHS)) {
    out = out.split(glyph).join(ascii);
  }
  out = out.replace(/10([shdcSHDC])/g, 'T$1');
  return out;
}

function parseSingleCard(pair: string): string | null {
  if (pair.length !== 2) return null;
  const rank = pair[0]!.toUpperCase();
  const suit = pair[1]!.toLowerCase();
  if (!RANKS_SET.has(rank) || !SUITS_SET.has(suit)) return null;
  return `${rank}${suit}`;
}

function formatShorthandAmount(amountMilliBb: number): string {
  const units = amountMilliBb / 1000;
  return Number.isInteger(units) ? String(units) : String(Number(units.toFixed(1)));
}

export function parseActionShorthandToken(rawToken: string): ParsedShorthandTokenResult {
  const normalized = normalizeTokenText(rawToken);
  if (!normalized) {
    return { ok: false, errorCode: 'empty_token', detail: rawToken };
  }

  if (normalized === '/') {
    return { ok: true, kind: 'street_sep', canonical: '/' };
  }

  const lower = normalized.toLowerCase();
  const posCanonical = POSITION_CANONICAL[lower];
  if (posCanonical) {
    return { ok: true, kind: 'position', position: posCanonical, canonical: posCanonical };
  }
  // The compiler knows which seat is hero's.
  if (lower === 'hero') {
    return { ok: true, kind: 'position', position: 'hero', canonical: 'hero' };
  }
  // Where hero sits, told in the sentence; and everyone still facing the bet folding.
  const heroSeat = POSITION_CANONICAL[/^hero=(.+)$/.exec(lower)?.[1] ?? ''];
  if (heroSeat) {
    return { ok: true, kind: 'hero_seat', position: heroSeat, canonical: `hero=${heroSeat}` };
  }
  const both = /^both=([fxc])$/.exec(lower)?.[1] as 'f' | 'x' | 'c' | undefined;
  if (both) {
    return { ok: true, kind: 'both', action: ({ f: 'fold', x: 'check', c: 'call' } as const)[both], canonical: lower };
  }
  const together = /^([^=]+&[^=]+)=([fxc])$/.exec(lower);
  const positions = together?.[1]!.split('&').map((seat) => (seat === 'hero' ? seat : POSITION_CANONICAL[seat]));
  if (together && positions?.every((seat) => seat !== undefined)) {
    return { ok: true, kind: 'together', positions, action: together[2] as 'f' | 'x' | 'c', canonical: lower };
  }
  const stakes = /^stakes=(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(lower);
  if (stakes && Number(stakes[2]) > 0) {
    return { ok: true, kind: 'stakes', smallBlind: Number(stakes[1]), bigBlind: Number(stakes[2]), canonical: lower };
  }
  if (lower === 'and' || HOLDING.has(lower) || LEADS.has(lower)) {
    return { ok: true, kind: 'lead', canonical: lower };
  }
  if (cardsWithoutSuits(normalized)) {
    return { ok: false, errorCode: 'missing_suits', detail: rawToken };
  }
  if (lower === 'f*') {
    return { ok: true, kind: 'fold_rest', canonical: 'f*' };
  }
  if (lower === 'f' || lower === 'fold') {
    return { ok: true, kind: 'fold', canonical: 'f' };
  }
  if (lower === 'x' || lower === 'k' || lower === 'check') {
    return { ok: true, kind: 'check', canonical: 'x' };
  }
  if (lower === 'c' || lower === 'call') {
    return { ok: true, kind: 'call', canonical: 'c' };
  }
  if (lower === 'allin' || lower === 'all-in' || lower === 'ai' || lower === 'jam') {
    return { ok: true, kind: 'all_in', canonical: 'allin' };
  }

  const shareMatch = /^b(\d{1,3})%$/.exec(lower);
  if (shareMatch && Number(shareMatch[1]) > 0) {
    return { ok: true, kind: 'bet_share', share: Number(shareMatch[1]) / 100, canonical: lower };
  }

  // A raise told as a multiple of the bet it raises (r3x), or as the smallest one allowed (rmin).
  const timesMatch = /^r(\d{1,2}(?:\.\d+)?)x$/.exec(lower);
  if (lower === 'rmin' || (timesMatch && Number(timesMatch[1]) > 1)) {
    return { ok: true, kind: 'raise_times', times: Number(timesMatch?.[1] ?? 0), canonical: lower };
  }

  // Bet or raise with optional ~ approximate marker: b12, r2.5, r~8, ~r8, b12~, etc.
  const aggroMatch = /^(~?)([br])(~?)([+-]?\d*(?:\.\d+)?)(~?)(bb)?$/i.exec(normalized);
  if (aggroMatch && aggroMatch[4]) {
    const [, leadTilde, verbRaw, midTilde, numText, tailTilde, unit] = aggroMatch;
    const approximate = Boolean(leadTilde || midTilde || tailTilde);
    const num = Number(numText);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, errorCode: 'invalid_amount', detail: rawToken };
    }
    const amountMilliBb = Math.round(num * 1000);
    if (!Number.isSafeInteger(amountMilliBb) || amountMilliBb <= 0) {
      return { ok: false, errorCode: 'invalid_amount', detail: rawToken };
    }
    const verb = verbRaw!.toLowerCase() as 'b' | 'r';
    const canonical = `${verb}${approximate ? '~' : ''}${formatShorthandAmount(amountMilliBb)}${unit ? 'bb' : ''}`;
    return {
      ok: true,
      kind: verb === 'b' ? 'bet' : 'raise',
      amountMilliBb,
      approximate,
      ...(unit ? { inBigBlinds: true as const } : {}),
      canonical,
    };
  }

  // Malformed b/r without positive numeric amount, e.g. "b", "r0", "r-5", "rabc"
  if (/^~?[br]/i.test(normalized) && !/^([2-9tjqka])([shdc])/i.test(normalized)) {
    return { ok: false, errorCode: 'invalid_amount', detail: rawToken };
  }

  // Single or compact glued board cards (1 to 5 cards, e.g. "Qh", "Qh7c2h")
  const compactCards = normalized.replace(/,/g, '');
  if (compactCards.length >= 2 && compactCards.length <= 10 && compactCards.length % 2 === 0) {
    let looksCardLike = true;
    for (let i = 0; i < compactCards.length; i += 2) {
      const rankChar = compactCards[i]!.toUpperCase();
      const suitChar = compactCards[i + 1]!.toLowerCase();
      if (!RANKS_SET.has(rankChar) && !SUITS_SET.has(suitChar)) {
        looksCardLike = false;
        break;
      }
    }
    if (looksCardLike) {
      const cards: string[] = [];
      for (let i = 0; i < compactCards.length; i += 2) {
        const parsed = parseSingleCard(compactCards.slice(i, i + 2));
        if (!parsed) {
          return { ok: false, errorCode: 'invalid_card', detail: rawToken };
        }
        if (cards.includes(parsed)) {
          return { ok: false, errorCode: 'duplicate_card', detail: parsed };
        }
        cards.push(parsed);
      }
      return {
        ok: true,
        kind: 'board_cards',
        cards,
        canonical: cards.join(''),
      };
    }
  }

  return { ok: false, errorCode: 'invalid_token', detail: rawToken };
}

export function validateActionShorthandToken(rawToken: string): {
  readonly valid: boolean;
  readonly reasonKey?: MessageKey;
  readonly detail?: string;
} {
  const res = parseActionShorthandToken(rawToken);
  if (res.ok) return { valid: true };
  if (res.errorCode === 'invalid_amount') {
    return { valid: false, reasonKey: 'recorder.shorthand.errAmount', detail: res.detail };
  }
  if (res.errorCode === 'missing_suits') {
    return { valid: false, reasonKey: 'recorder.shorthand.errSuitsMissing', detail: res.detail };
  }
  if (res.errorCode === 'invalid_card' || res.errorCode === 'duplicate_card') {
    return { valid: false, reasonKey: 'recorder.shorthand.errCard', detail: res.detail };
  }
  return { valid: false, reasonKey: 'recorder.shorthand.errToken', detail: res.detail };
}

export function tokenizeActionShorthandLine(rawLine: string): readonly string[] {
  // A slash ends a street, except inside a share of the pot ("2/3") or the stakes ("5/10", "$1/$2").
  return plainWordsToShorthand(rawLine.replace(/(^|\s)w\/\s?/gi, '$1with ').replace(/(?<![\w/.=])[$€£₪]?\d+(?:\.\d+)?\/[$€£₪]?\d+(?:\.\d+)?(?![\w/])|(?<=stakes=)\S+|\//g, (m) => (m === '/' ? ' / ' : m)).split(/\s+/));
}

export type SizesInBigBlinds =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | { readonly ok: false; readonly reason: 'under_big_blind' | 'small_blind'; readonly token: string; readonly stakes: string };

/**
 * With the stakes said, sizes are chips: "5/10, raises to 30" is 3 bb. Sizes marked bb stay as said. A size that is
 * not a whole tenth of a big blind is rounded to one and marked approximate, as a share of the pot is.
 */
export function sizesInBigBlinds(tokens: readonly string[]): SizesInBigBlinds {
  const parsed = tokens.map((token) => parseActionShorthandToken(token));
  const stakes = parsed.find((p) => p.ok && p.kind === 'stakes');
  if (!stakes?.ok || stakes.kind !== 'stakes') return { ok: true, tokens };
  const { smallBlind, bigBlind } = stakes;
  const said = `${smallBlind}/${bigBlind}`;
  // The recorder plays every hand with a small blind of half the big one; 2/5 is a table it already offers.
  if (smallBlind * 2 !== bigBlind && said !== '2/5') return { ok: false, reason: 'small_blind', token: said, stakes: said };
  const out: string[] = [];
  for (const [i, p] of parsed.entries()) {
    if (p.ok && p.kind === 'stakes') continue;
    if (!p.ok || (p.kind !== 'bet' && p.kind !== 'raise')) {
      out.push(tokens[i]!);
      continue;
    }
    const inBb = p.inBigBlinds ? p.amountMilliBb / 1000 : p.amountMilliBb / 1000 / bigBlind;
    if (inBb < 1) return { ok: false, reason: 'under_big_blind', token: tokens[i]!, stakes: said };
    const tenths = p.inBigBlinds ? inBb * 10 : Math.round(inBb * 10);
    const approximate = p.approximate || Math.abs(inBb * 10 - tenths) > 1e-6;
    out.push(`${p.kind === 'bet' ? 'b' : 'r'}${approximate ? '~' : ''}${tenths / 10}`);
  }
  return { ok: true, tokens: out };
}
