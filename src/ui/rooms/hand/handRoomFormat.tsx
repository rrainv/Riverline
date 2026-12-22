import {
  type HandRecorderStore,
  type RecorderLadderOption,
} from '../../../domain/hand';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import type { ThinkingReasonId } from '../../../domain/storage';
import { formatNumber, formatPercent, t } from '../../../i18n';
import { type SeatEmblem } from '../../kit/felt-table/FeltTable';
import { cx } from '../../kit/state';
import styles from './HandRoom.module.css';

export const RANKS_HIGH_TO_LOW = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;
export const SUITS_LIST = ['s', 'h', 'd', 'c'] as const;
export const SUIT_GLYPHS: Readonly<Record<string, string>> = {
  s: '\u2660\uFE0E',
  h: '\u2665\uFE0E',
  d: '\u2666\uFE0E',
  c: '\u2663\uFE0E',
};
export const SEAT_EMBLEMS: readonly SeatEmblem[] = ['wave', 'bars', 'prism', 'orbits', 'arc', 'grid', 'pie', 'eye'];
export const THINKING_REASONS: readonly ThinkingReasonId[] = [
  'stealing',
  'value',
  'draw',
  'pot_committed',
  'bluff_catch',
];

export function formatCardGlyph(code: string): string {
  if (code.length !== 2) return code;
  const r = code[0] === 'T' ? '10' : code[0]!;
  const s = SUIT_GLYPHS[code[1]!] ?? code[1]!;
  return `${r}${s}`;
}

/** Card-face suit colour classes for the hero mini cards (deck-aware via CSS). */
export function heroCardSuitClasses(code: string): string | false | undefined {
  const suit = code.length === 2 ? code[1] : '';
  if (suit === 'h') return styles.studioHeroCardRed;
  if (suit === 'd') return cx(styles.studioHeroCardRed, styles.studioHeroCardDiamond);
  if (suit === 'c') return styles.studioHeroCardClub;
  return false;
}

export const SCRIPT_STREETS = ['preflop', 'flop', 'turn', 'river'] as const;
export type ScriptStreet = (typeof SCRIPT_STREETS)[number];

export const STREET_BADGE_CODES: Readonly<Record<ScriptStreet, string>> = {
  preflop: 'PREFLOP',
  flop: 'FLOP',
  turn: 'TURN',
  river: 'RIVER',
};

export function formatCompactActionCode(act: {
  readonly type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
  readonly amountMilliBb?: number;
  readonly approximate?: boolean;
}): string {
  const approx = act.approximate ? '~' : '';
  const amt =
    act.amountMilliBb !== undefined && act.type !== 'fold' && act.type !== 'check'
      ? formatUnitsValue(act.amountMilliBb)
      : '';
  switch (act.type) {
    case 'fold':
      return 'F';
    case 'check':
      return 'X';
    case 'call':
      return amt ? `C${amt}` : 'C';
    case 'bet':
      return `B${approx}${amt}`;
    case 'raise':
      return `R${approx}${amt}`;
    case 'all_in':
      return amt ? `AI${amt}` : 'AI';
  }
}

export function getStreetBoardSlice(street: ScriptStreet, board: readonly string[]): readonly string[] {
  if (street === 'flop') return board.slice(0, 3);
  if (street === 'turn') return board.slice(3, 4);
  if (street === 'river') return board.slice(4, 5);
  return [];
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function formatUnitsValue(milliBb: number): string {
  const units = milliBb / 1000;
  return formatNumber(units, { maximumFractionDigits: 1 });
}

export function formatAmountWithUnit(milliBb: number, unit: 'bb' | '₪'): string {
  const num = formatUnitsValue(milliBb);
  return unit === '₪' ? `₪${num}` : `${num} bb`;
}

export function formatStreetLabel(street: string): string {
  switch (street) {
    case 'preflop':
      return t('recorder.street.preflop');
    case 'flop':
      return t('recorder.street.flop');
    case 'turn':
      return t('recorder.street.turn');
    case 'river':
      return t('recorder.street.river');
    default:
      return street;
  }
}

export function formatActionWord(type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'): string {
  switch (type) {
    case 'fold':
      return t('recorder.tickets.fold');
    case 'check':
      return t('recorder.tickets.check');
    case 'call':
      return t('recorder.tickets.call');
    case 'bet':
      return t('recorder.tickets.bet');
    case 'raise':
      return t('recorder.tickets.raise');
    case 'all_in':
      return t('recorder.tickets.allIn');
  }
}

export function formatCostDetail(opt: RecorderLadderOption): string {
  const pct = opt.potShare !== null ? formatPercent(opt.potShare, 0) : '';
  if (!pct) return '';
  if (opt.sprAfterCalled !== null) {
    return t('recorder.tickets.costShareSpr', {
      pct,
      spr: formatNumber(opt.sprAfterCalled, { maximumFractionDigits: 1 }),
    });
  }
  return t('recorder.tickets.costShare', { pct });
}

export interface HandMotionSnapshot {
  readonly handId: string;
  readonly heroCards: readonly [string | undefined, string | undefined];
  readonly board: readonly string[];
  readonly street: string;
  readonly potMilliBb: number;
  readonly actionCount: number;
  readonly isSettled: boolean;
  readonly foldedIds: ReadonlySet<string>;
  readonly revealedIds: ReadonlySet<string>;
  readonly contributingSeatIds: readonly string[];
  readonly activeNonFoldedSeatIds: readonly string[];
}

export interface HandMotionTracker {
  lastSig: string | null;
  prev: HandMotionSnapshot | null;
  dealHeroIndices: ReadonlySet<number>;
  dealBoardFrom: number;
  foldedSeatIds: ReadonlySet<string>;
  revealedSeatIds: ReadonlySet<string>;
  chipTrigger: number;
  chipSeats: readonly string[];
}

export type CardPickerTarget =
  | { readonly kind: 'hero'; readonly slotIndex: 0 | 1; readonly title: string }
  | { readonly kind: 'reveal'; readonly playerId: string; readonly title: string };

export interface HandRoomProps {
  store: HandRecorderStore;
  readonly onReturnToNight?: (nightSessionId: string) => void;
  readonly onOpenInEquity?: (input: {
    readonly board: readonly string[];
    readonly players: readonly {
      readonly label: string;
      readonly rawInput: string;
      readonly isHero: boolean;
    }[];
  }) => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
}
