/**
 * The teacher's first question about a decision: is there anything here worth saying?
 * Every screen asks this one judge (docs/plans/2026-12-22-teacher-judge-design.md).
 */
import {
  buildPreflopVerdict,
  handClassOfCards,
  type PreflopVerdictAction,
  type PreflopVerdictAction3,
  type PreflopVerdictInput,
  type PreflopVerdictReady,
} from '../personal-strategy/preflop-verdict';
import type { PokerState } from '../schema';
import type { NarrativeLocale } from './facts';

/** At or above this share the solved tables take one action: the hand is "pure". */
const PURE = 0.95;
/** Below this no action leads clearly: the spot is close. */
const CLEAR = 0.7;

const RANKS = 'AKQJT98765432';

export type PreflopJudgementKind =
  | 'obvious_followed'
  | 'obvious_not_followed'
  | 'close'
  | 'worth_a_look';

export interface PreflopJudgement {
  readonly kind: PreflopJudgementKind;
  readonly handClass: string;
  /** The action the tables take most often with this hand. */
  readonly top: PreflopVerdictAction3;
  readonly verdict: PreflopVerdictReady;
}

/** The preflop actions of a played hand, in the shape the tables are asked about. */
export function preflopActionsFromState(state: PokerState): PreflopVerdictAction[] {
  const seat = new Map(state.players.map((p) => [p.playerId, p.position ?? '']));
  return state.actionHistory
    .filter((r) => r.street === 'preflop')
    .map((r) => ({
      positionLabel: seat.get(r.playerId) ?? '',
      type: r.submittedAction.type,
      ...(r.submittedAction.amountToMilliBb
        ? { amountToMilliBb: r.submittedAction.amountToMilliBb }
        : {}),
    }));
}

function cardsOf(high: number, low: number, suited: boolean): [string, string] {
  return [`${RANKS[high]}s`, `${RANKS[low]}${suited ? 's' : 'h'}`];
}

/** The hands one rank away, of the same kind: pair, suited or offsuit. */
function neighbours(handClass: string): [string, string][] {
  const high = RANKS.indexOf(handClass[0]!);
  const low = RANKS.indexOf(handClass[1]!);
  if (high === low) {
    return [high - 1, high + 1].filter((r) => r >= 0 && r < 13).map((r) => cardsOf(r, r, false));
  }
  const suited = handClass[2] === 's';
  return [
    [high - 1, low],
    [high + 1, low],
    [high, low - 1],
    [high, low + 1],
  ]
    .filter(([h, l]) => h! >= 0 && l! < 13 && h! < l!)
    .map(([h, l]) => cardsOf(h!, l!, suited));
}

function topOf(mix: PreflopVerdictReady['mix']): PreflopVerdictAction3 {
  return (['raise', 'call', 'fold'] as const).reduce((a, b) => (mix[b] > mix[a] ? b : a));
}

export function judgePreflop(input: PreflopVerdictInput): PreflopJudgement | null {
  const verdict = buildPreflopVerdict(input);
  const handClass = handClassOfCards(input.heroCards);
  if (verdict.status !== 'ready' || !handClass) return null;
  const top = topOf(verdict.mix);
  // A hand is easy when it is pure and so are the hands next to it: the line is far away.
  const easy =
    verdict.mix[top] >= PURE &&
    neighbours(handClass).every((heroCards) => {
      const near = buildPreflopVerdict({ ...input, heroCards });
      return near.status === 'ready' && near.mix[top] >= PURE;
    });
  const kind: PreflopJudgementKind = easy
    ? verdict.played === top
      ? 'obvious_followed'
      : 'obvious_not_followed'
    : verdict.mix[top] < CLEAR
      ? 'close'
      : 'worth_a_look';
  return { kind, handClass, top, verdict };
}

const EASY: Readonly<Record<PreflopVerdictAction3, Record<NarrativeLocale, string>>> = {
  fold: { en: 'Easy fold.', ru: 'Простой пас.', he: 'פולד קל.' },
  call: { en: 'Easy call.', ru: 'Простой колл.', he: 'קול קל.' },
  raise: { en: 'Easy raise.', ru: 'Простой рейз.', he: 'רייז קל.' },
};

const ALMOST_ALWAYS: Readonly<Record<PreflopVerdictAction3, Record<NarrativeLocale, string>>> = {
  fold: { en: 'folds', ru: 'пасует', he: 'מקפל' },
  call: { en: 'calls', ru: 'коллирует', he: 'משלם' },
  raise: { en: 'raises', ru: 'рейзит', he: 'מעלה' },
};

const NOUN: Readonly<Record<PreflopVerdictAction3, Record<NarrativeLocale, string>>> = {
  fold: { en: 'fold', ru: 'пас', he: 'פולד' },
  call: { en: 'call', ru: 'колл', he: 'קול' },
  raise: { en: 'raise', ru: 'рейз', he: 'רייז' },
};

const ltr = (text: string): string => `\u2066${text}\u2069`;

/**
 * The one line the judge has for this decision, or null where the frequency explanation says it
 * better (`worth_a_look`).
 */
export function judgementLine(j: PreflopJudgement, locale: NarrativeLocale): string | null {
  if (j.kind === 'obvious_followed') return EASY[j.top][locale];
  const hand = ltr(j.handClass);
  if (j.kind === 'obvious_not_followed') {
    const does = ALMOST_ALWAYS[j.top][locale];
    if (locale === 'ru') return `С ${hand} базовая стратегия здесь почти всегда ${does}.`;
    if (locale === 'he') return `עם ${hand} קו הבסיס כמעט תמיד ${does} כאן.`;
    return `With ${hand} the baseline almost always ${does} here.`;
  }
  if (j.kind === 'close') {
    const parts = (['raise', 'call', 'fold'] as const)
      .map((a) => ({ a, pct: Math.round(j.verdict.mix[a] * 100) }))
      .filter((p) => p.pct > 0)
      .sort((x, y) => y.pct - x.pct)
      .map((p) => `${NOUN[p.a][locale]} ${ltr(`${p.pct}%`)}`)
      .join(', ');
    if (locale === 'ru') return `С ${hand} это близкое решение: ${parts}.`;
    if (locale === 'he') return `עם ${hand} זו החלטה צמודה: ${parts}.`;
    return `With ${hand} this is a close one: ${parts}.`;
  }
  return null;
}
