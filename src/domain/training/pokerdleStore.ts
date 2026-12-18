export type PokerdleCategory = 'flush' | 'straight' | 'full_house' | 'two_pair' | 'trips';

export type PokerdleSlotStatus = 'exact' | 'present' | 'rank_only' | 'absent';

export interface PokerdleSlotResult {
  readonly card: string;
  readonly status: PokerdleSlotStatus;
  readonly suitMatch: boolean;
}

export interface PokerdleGuessRow {
  readonly cards: readonly [string, string, string, string, string];
  readonly results: readonly PokerdleSlotResult[];
}

export interface PokerdlePuzzle {
  readonly dateKey: string;
  readonly seed: number;
  readonly category: PokerdleCategory;
  readonly secret: readonly [string, string, string, string, string];
}

export interface PokerdleStats {
  readonly played: number;
  readonly won: number;
  readonly distribution: readonly [number, number, number, number, number, number];
  readonly lastDailyDateKey: string | null;
}

const STORAGE_KEY = 'riverline.pokerdle.v1';

export const POKERDLE_RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;
export const POKERDLE_SUITS = ['s', 'h', 'd', 'c'] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function hashDateKey(dateKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i += 1) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickDistinct<T>(arr: readonly T[], count: number, rng: () => number): T[] {
  const pool = [...arr];
  const out: T[] = [];
  for (let i = 0; i < count && pool.length > 0; i += 1) {
    const idx = Math.floor(rng() * pool.length);
    out.push(pool.splice(idx, 1)[0]!);
  }
  return out;
}

function rankIndex(card: string): number {
  const r = card.slice(0, -1).toUpperCase();
  return POKERDLE_RANKS.indexOf(r as (typeof POKERDLE_RANKS)[number]);
}

function suitIndex(card: string): number {
  const s = card.slice(-1).toLowerCase();
  return POKERDLE_SUITS.indexOf(s as (typeof POKERDLE_SUITS)[number]);
}

function sortCardsDesc(cards: string[]): [string, string, string, string, string] {
  const sorted = [...cards].sort((a, b) => rankIndex(a) - rankIndex(b) || suitIndex(a) - suitIndex(b));
  return [sorted[0]!, sorted[1]!, sorted[2]!, sorted[3]!, sorted[4]!];
}

export function generatePokerdlePuzzle(dateKey: string, seedOverride?: number): PokerdlePuzzle {
  const seed = seedOverride ?? hashDateKey(dateKey);
  const rng = mulberry32(seed);
  const categories: readonly PokerdleCategory[] = ['flush', 'straight', 'full_house', 'two_pair', 'trips'];
  const category = categories[Math.floor(rng() * categories.length)]!;

  let cards: string[] = [];

  if (category === 'flush') {
    const suit = POKERDLE_SUITS[Math.floor(rng() * 4)]!;
    let ranks = pickDistinct(POKERDLE_RANKS, 5, rng);
    // Avoid accidental straight flush
    const idxs = ranks.map((r) => POKERDLE_RANKS.indexOf(r)).sort((a, b) => a - b);
    if (idxs[4]! - idxs[0]! === 4) {
      ranks = ['A', 'K', 'J', '8', '4'];
    }
    cards = ranks.map((r) => `${r}${suit}`);
  } else if (category === 'straight') {
    // High card index 0..8 (A-high down to 6-high)
    const startIdx = Math.floor(rng() * 9);
    const ranks = POKERDLE_RANKS.slice(startIdx, startIdx + 5);
    const suits = ranks.map(() => POKERDLE_SUITS[Math.floor(rng() * 4)]!);
    // Ensure not all same suit
    if (suits.every((s) => s === suits[0])) {
      suits[4] = suits[0] === 's' ? 'h' : 's';
    }
    cards = ranks.map((r, i) => `${r}${suits[i]}`);
  } else if (category === 'full_house') {
    const [rTrip, rPair] = pickDistinct(POKERDLE_RANKS, 2, rng);
    const sTrip = pickDistinct(POKERDLE_SUITS, 3, rng);
    const sPair = pickDistinct(POKERDLE_SUITS, 2, rng);
    cards = [...sTrip.map((s) => `${rTrip}${s}`), ...sPair.map((s) => `${rPair}${s}`)];
  } else if (category === 'two_pair') {
    const [r1, r2, rK] = pickDistinct(POKERDLE_RANKS, 3, rng);
    const s1 = pickDistinct(POKERDLE_SUITS, 2, rng);
    const s2 = pickDistinct(POKERDLE_SUITS, 2, rng);
    const sK = POKERDLE_SUITS[Math.floor(rng() * 4)]!;
    cards = [...s1.map((s) => `${r1}${s}`), ...s2.map((s) => `${r2}${s}`), `${rK}${sK}`];
  } else {
    const [rTrip, rK1, rK2] = pickDistinct(POKERDLE_RANKS, 3, rng);
    const sTrip = pickDistinct(POKERDLE_SUITS, 3, rng);
    const sK1 = POKERDLE_SUITS[Math.floor(rng() * 4)]!;
    const sK2 = POKERDLE_SUITS[Math.floor(rng() * 4)]!;
    cards = [...sTrip.map((s) => `${rTrip}${s}`), `${rK1}${sK1}`, `${rK2}${sK2}`];
  }

  return {
    dateKey,
    seed,
    category,
    secret: sortCardsDesc(cards),
  };
}

export function evaluatePokerdleGuess(
  guess: readonly [string, string, string, string, string],
  secret: readonly [string, string, string, string, string],
): PokerdleGuessRow {
  const secretSet = new Set(secret);
  const secretRanks = new Set(secret.map((c) => c.slice(0, -1).toUpperCase()));

  const results: PokerdleSlotResult[] = guess.map((card, i) => {
    const target = secret[i]!;
    const rank = card.slice(0, -1).toUpperCase();
    const suit = card.slice(-1).toLowerCase();
    const targetSuit = target.slice(-1).toLowerCase();

    if (card === target) {
      return { card, status: 'exact', suitMatch: true };
    }
    if (secretSet.has(card)) {
      return { card, status: 'present', suitMatch: suit === targetSuit };
    }
    if (secretRanks.has(rank)) {
      return { card, status: 'rank_only', suitMatch: suit === targetSuit };
    }
    return { card, status: 'absent', suitMatch: suit === targetSuit };
  });

  return { cards: guess, results };
}

export function buildPokerdleShareGrid(
  puzzle: PokerdlePuzzle,
  rows: readonly PokerdleGuessRow[],
  won: boolean,
): string {
  const score = won ? `${rows.length}/6` : 'X/6';
  const lines = rows.map((row) =>
    row.results
      .map((r) =>
        r.status === 'exact'
          ? '🟩'
          : r.status === 'present' || r.status === 'rank_only'
            ? '🟨'
            : '⬛',
      )
      .join(''),
  );
  return [`♠ Riverline Pokerdle ${puzzle.dateKey} · ${score}`, ...lines].join('\n');
}

export function loadPokerdleStats(): PokerdleStats {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { played: 0, won: 0, distribution: [0, 0, 0, 0, 0, 0], lastDailyDateKey: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { played: 0, won: 0, distribution: [0, 0, 0, 0, 0, 0], lastDailyDateKey: null };
    const parsed = JSON.parse(raw) as Partial<PokerdleStats>;
    const dist =
      Array.isArray(parsed.distribution) && parsed.distribution.length === 6
        ? (parsed.distribution as [number, number, number, number, number, number])
        : ([0, 0, 0, 0, 0, 0] as const);
    return {
      played: typeof parsed.played === 'number' ? parsed.played : 0,
      won: typeof parsed.won === 'number' ? parsed.won : 0,
      distribution: dist,
      lastDailyDateKey: typeof parsed.lastDailyDateKey === 'string' ? parsed.lastDailyDateKey : null,
    };
  } catch {
    return { played: 0, won: 0, distribution: [0, 0, 0, 0, 0, 0], lastDailyDateKey: null };
  }
}

export function recordPokerdleResult(won: boolean, attempts: number, dateKey: string): PokerdleStats {
  const prev = loadPokerdleStats();
  const nextDist = [...prev.distribution] as [number, number, number, number, number, number];
  if (won && attempts >= 1 && attempts <= 6) {
    const idx = attempts - 1;
    nextDist[idx] = (nextDist[idx] ?? 0) + 1;
  }
  const next: PokerdleStats = {
    played: prev.played + 1,
    won: prev.won + (won ? 1 : 0),
    distribution: nextDist,
    lastDailyDateKey: dateKey,
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return next;
}
