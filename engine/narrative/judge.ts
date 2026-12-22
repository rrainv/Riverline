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
import { POSITIONS_BY_TABLE_SIZE } from '../positions';
import { deriveExactHandFacts } from '../range-analysis';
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
  /** How far down hands of this kind are played from here. Not set for easy decisions. */
  readonly line?: PreflopLine;
  /**
   * The earliest seat that opens this hand, `any` when every seat does, null when none does. Only
   * for a hand first to act at a table of more than two.
   */
  readonly opensFrom?: string | null;
}

/** Hands sharing a high card and suitedness, or the pairs: the weakest one still played. */
export interface PreflopLine {
  readonly kind: 'pair' | 'suited' | 'offsuit';
  readonly high: string;
  readonly lowest: string | null;
}

/** Played (raised or called) at least half the time. */
const PLAYED = 0.5;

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

function continues(input: PreflopVerdictInput, heroCards: [string, string]): boolean {
  const v = buildPreflopVerdict({ ...input, heroCards });
  return v.status === 'ready' && v.mix.raise + v.mix.call >= PLAYED;
}

/** Walks down from the strongest hand of the kind until one is mostly folded. */
function lineFor(input: PreflopVerdictInput, handClass: string): PreflopLine {
  const pair = handClass[0] === handClass[1];
  const suited = handClass[2] === 's';
  const high = pair ? 0 : RANKS.indexOf(handClass[0]!);
  let lowest: string | null = null;
  for (let low = pair ? 0 : high + 1; low < 13; low += 1) {
    if (!continues(input, cardsOf(pair ? low : high, low, suited))) break;
    lowest = pair ? `${RANKS[low]}${RANKS[low]}` : `${RANKS[high]}${RANKS[low]}${suited ? 's' : 'o'}`;
  }
  return { kind: pair ? 'pair' : suited ? 'suited' : 'offsuit', high: pair ? '' : RANKS[high]!, lowest };
}

function opensFrom(input: PreflopVerdictInput): string | null | undefined {
  const seats = POSITIONS_BY_TABLE_SIZE[input.seatCount]?.filter((p) => p !== 'BB');
  if (!seats || input.seatCount <= 2) return undefined;
  for (const [index, position] of seats.entries()) {
    const actions: PreflopVerdictAction[] = seats
      .slice(0, index + 1)
      .map((positionLabel) => ({ positionLabel, type: 'fold' }));
    if (continues({ ...input, actions, decisionIndex: index }, [...input.heroCards] as [string, string])) {
      return index === 0 ? 'any' : position;
    }
  }
  return null;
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
  if (kind === 'obvious_followed' || kind === 'obvious_not_followed') {
    return { kind, handClass, top, verdict };
  }
  const seat = verdict.spotClass === 'preflop_rfi' ? opensFrom(input) : undefined;
  return {
    kind,
    handClass,
    top,
    verdict,
    line: lineFor(input, handClass),
    ...(seat !== undefined ? { opensFrom: seat } : {}),
  };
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

const HIGH_KIND: Readonly<Record<'suited' | 'offsuit', Record<NarrativeLocale, string>>> = {
  suited: { en: 'suited', ru: 'одномастные', he: 'באותה סדרה' },
  offsuit: { en: 'offsuit', ru: 'разномастные', he: 'בסדרות שונות' },
};

function lineSentence(line: PreflopLine, locale: NarrativeLocale): string {
  const lowest = line.lowest ? ltr(line.lowest) : null;
  if (line.kind === 'pair') {
    if (locale === 'ru') return lowest ? `Отсюда играются пары до ${lowest}.` : 'Отсюда пары не играются.';
    if (locale === 'he') return lowest ? `מכאן משחקים זוגות עד ${lowest}.` : 'מכאן לא משחקים זוגות.';
    return lowest ? `From here it plays pairs down to ${lowest}.` : 'From here it plays no pairs.';
  }
  const kind = HIGH_KIND[line.kind][locale];
  const high = ltr(line.high);
  if (locale === 'ru') {
    return lowest ? `Отсюда ${kind} руки с ${high} играются до ${lowest}.` : `Отсюда ${kind} руки с ${high} не играются.`;
  }
  if (locale === 'he') {
    return lowest ? `מכאן משחקים ידי ${high} ${kind} עד ${lowest}.` : `מכאן לא משחקים ידי ${high} ${kind}.`;
  }
  return lowest ? `From here it plays ${high} ${kind} down to ${lowest}.` : `From here it plays no ${high} ${kind} hand.`;
}

function seatSentence(handClass: string, seat: string | null, locale: NarrativeLocale): string {
  const hand = ltr(handClass);
  if (seat === 'any') {
    if (locale === 'ru') return `${hand} открывается с любой позиции.`;
    if (locale === 'he') return `את ${hand} פותחים מכל עמדה.`;
    return `${hand} opens from any seat.`;
  }
  if (seat === null) {
    if (locale === 'ru') return `${hand} не открывается ни с одной позиции.`;
    if (locale === 'he') return `את ${hand} לא פותחים מאף עמדה.`;
    return `${hand} does not open from any seat.`;
  }
  if (locale === 'ru') return `${hand} начинает открываться с позиции ${ltr(seat)}.`;
  if (locale === 'he') return `את ${hand} מתחילים לפתוח מעמדת ${ltr(seat)}.`;
  return `${hand} starts opening from ${ltr(seat)}.`;
}

/** What the tables can add about this hand: the line, then the seat. */
export function insightLines(
  j: Pick<PreflopJudgement, 'handClass' | 'line' | 'opensFrom'>,
  locale: NarrativeLocale,
): string[] {
  return [
    ...(j.line ? [lineSentence(j.line, locale)] : []),
    ...(j.opensFrom !== undefined ? [seatSentence(j.handClass, j.opensFrom, locale)] : []),
  ];
}

/** Everything the teacher says about a decision where no other explanation is on screen. */
export function teacherText(j: PreflopJudgement, locale: NarrativeLocale): string {
  const line = judgementLine(j, locale);
  if (line !== null && j.kind !== 'close') return line;
  const hand = ltr(j.handClass);
  const does = ALMOST_ALWAYS[j.top][locale];
  const headline =
    line ??
    (locale === 'ru'
      ? `С ${hand} базовая стратегия здесь обычно ${does}.`
      : locale === 'he'
        ? `עם ${hand} קו הבסיס בדרך כלל ${does} כאן.`
        : `With ${hand} the baseline mostly ${does} here.`);
  return [headline, ...insightLines(j, locale)].join(' ');
}

const MADE_HAND: Readonly<Record<string, Record<NarrativeLocale, string>>> = {
  overpair: { en: 'an overpair', ru: 'оверпара', he: 'אוברפייר' },
  top_pair: { en: 'top pair', ru: 'топ-пара', he: 'זוג עליון' },
  middle_pair: { en: 'middle pair', ru: 'средняя пара', he: 'זוג אמצעי' },
  lower_pair: { en: 'a low pair', ru: 'младшая пара', he: 'זוג נמוך' },
  pocket_pair: { en: 'a pocket pair below the top card', ru: 'карманная пара младше старшей карты борда', he: 'זוג כיס נמוך מהקלף הגבוה' },
  board_pair: { en: 'only the board pair', ru: 'только пара борда', he: 'רק את הזוג שעל הלוח' },
  two_pair: { en: 'two pair', ru: 'две пары', he: 'שני זוגות' },
  set: { en: 'a set', ru: 'сет', he: 'סט' },
  trips: { en: 'trips', ru: 'трипс', he: 'טריפס' },
  high_card: { en: 'no pair', ru: 'нет пары', he: 'אין זוג' },
  straight: { en: 'a straight', ru: 'стрит', he: 'רצף' },
  flush: { en: 'a flush', ru: 'флеш', he: 'צבע' },
  full_house: { en: 'a full house', ru: 'фулл-хаус', he: 'פול האוס' },
  four_of_a_kind: { en: 'four of a kind', ru: 'каре', he: 'רביעייה' },
  straight_flush: { en: 'a straight flush', ru: 'стрит-флеш', he: 'רצף צבע' },
};

const DRAWS: Readonly<Record<'flush' | 'open' | 'gutshot', Record<NarrativeLocale, string>>> = {
  flush: { en: 'a flush draw', ru: 'флеш-дро', he: 'דרו לצבע' },
  open: { en: 'an open-ended straight draw', ru: 'двустороннее стрит-дро', he: 'דרו פתוח לרצף' },
  gutshot: { en: 'a gutshot', ru: 'гатшот (стрит-дро в одну карту)', he: 'גאטשוט' },
};

function boardFactsFor(heroCards: readonly string[], board: readonly string[]) {
  const facts = deriveExactHandFacts({ heroCards, board });
  if (!facts.available || board.length < 3 || !facts.primaryCategory) return null;
  const relationship = facts.relationship ?? '';
  // Sets and pairs are named by how they relate to the board, bigger hands by category.
  const made =
    facts.primaryCategory === 'one_pair' || facts.primaryCategory === 'three_of_a_kind'
      ? relationship
      : facts.primaryCategory === 'two_pair'
        ? 'two_pair'
        : facts.primaryCategory;
  const live = board.length < 5;
  const draws: ('flush' | 'open' | 'gutshot')[] = [];
  if (live && facts.draws.flushDraw) draws.push('flush');
  if (live && (facts.draws.openEndedStraightDraw || facts.draws.doubleGutshot)) draws.push('open');
  else if (live && facts.draws.gutshot) draws.push('gutshot');
  return { made: MADE_HAND[made] ? made : facts.primaryCategory, draws, overcards: facts.draws.overcardCount };
}

/** What you hold on this board, or null before the flop. */
export function handLine(
  heroCards: readonly string[],
  board: readonly string[],
  locale: NarrativeLocale,
): string | null {
  const f = boardFactsFor(heroCards, board);
  const made = f && MADE_HAND[f.made];
  if (!f || !made) return null;
  const draws = f.draws.map((d) => DRAWS[d][locale]);
  const and = { en: ' and ', ru: ' и ', he: ' ו-' }[locale];
  const extra = draws.length ? { en: ', with ', ru: ', есть ', he: ', עם ' }[locale] + draws.join(and) : '';
  const lead = { en: 'You have ', ru: 'У вас ', he: 'יש לך ' }[locale];
  // "No pair" reads as its own clause in Russian and Hebrew.
  return `${f.made === 'high_card' && locale === 'he' ? '' : lead}${made[locale]}${extra}.`;
}

/**
 * Calling a bet of half the pot or more with no pair, no draw and no card above the board.
 * `potMilliBb` is the pot including that bet.
 */
export function emptyCall(
  heroCards: readonly string[],
  board: readonly string[],
  price: { readonly toCallMilliBb: number; readonly potMilliBb: number },
): boolean {
  const f = boardFactsFor(heroCards, board);
  if (!f || price.toCallMilliBb * 3 < price.potMilliBb) return false;
  return f.made === 'high_card' && f.draws.length === 0 && f.overcards === 0 && !heroCards.some((c) => c[0] === 'A');
}

export function emptyCallLine(locale: NarrativeLocale): string {
  return {
    en: 'You called a big bet with no pair and no draw.',
    ru: 'Вы заколлировали крупную ставку без пары и без дро.',
    he: 'השווית הימור גדול בלי זוג ובלי דרו.',
  }[locale];
}
