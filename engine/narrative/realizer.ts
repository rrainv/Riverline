import { deepFreeze } from '../freeze';
import { evaluateClaimGate } from './claimGate';
import { realizeMix } from './mix';
import type {
  DecisionFacts,
  ExplanationCardModel,
  HandStoryFacts,
  NarrativeDepth,
  NarrativeLocale,
  NarrativeVoice,
} from './facts';

const LRI = '\u2066';
const PDI = '\u2069';

/**
 * Wraps poker notation (cards, boards, ranges, BB amounts, 3-bet) in Unicode
 * Left-to-Right Isolate (LRI/PDI) so Hebrew RTL never reverses rank/suit order.
 */
export function bidiLtr(text: string): string {
  return `${LRI}${text}${PDI}`;
}

const SUIT_GLYPH: Record<string, string> = {
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
};

export function formatCardToken(card: string): string {
  if (card.length === 2) {
    const rank = card[0]!.toUpperCase();
    const suit = SUIT_GLYPH[card[1]!.toLowerCase()];
    if (suit) return `${rank}${suit}`;
  }
  return card;
}

export function formatBoardRun(board: readonly string[]): string {
  return bidiLtr(board.map(formatCardToken).join(' '));
}

function fmt1(v: number): string {
  return v.toFixed(1);
}

function fmt2(v: number): string {
  return v.toFixed(2);
}

export interface RealizeOptions {
  readonly locale: NarrativeLocale;
  readonly voice: NarrativeVoice;
  readonly depth: NarrativeDepth;
}

/**
 * NL-F3 + NL-F4: Deterministic 3-layer Explanation Card realizer (EN / RU / HE).
 * - Identical numbers across blunt & gentle voices.
 * - Zero em/en dashes, zero engine jargon, strict claim-gate compliance.
 */
export function realizeExplanationCard(
  facts: DecisionFacts,
  opts: RealizeOptions,
): ExplanationCardModel {
  const claim = evaluateClaimGate(facts);
  const { locale, voice, depth } = opts;
  const hand = bidiLtr(facts.heroHand);
  const gapStr = bidiLtr(`${fmt2(claim.evGapBb)} bb`);
  const best = facts.bestAction ?? '';
  const chosen = facts.chosenAction;

  if (claim.reasonCode === 'mix_band' && facts.mix) {
    const said = realizeMix(facts, facts.mix, locale);
    return deepFreeze({
      strength: claim.strength,
      tier: claim.tier,
      layer1Rule: said.rule,
      layer2Why: depth === 'concise' ? null : said.why,
      layer3Example: depth === 'deep' ? said.sure : null,
    });
  }

  // --- Layer 1: Direct Rule / Verdict ---
  let layer1Rule = '';
  if (claim.reasonCode === 'no_comparison') {
    if (best && facts.bestActionFreqPct !== undefined) {
      const freq = bidiLtr(`${Math.round(facts.bestActionFreqPct)}%`);
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} базовая стратегия солвера чаще всего выбирает ${best} (${freq}).`
          : locale === 'he'
            ? `עם ${hand} קו הבסיס של הסולבר בוחר לרוב ב-${best} (${freq}).`
            : `With ${hand} the solver baseline most often takes ${best} (${freq}).`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `Другие действия для ${hand} не сравнивались, поэтому вердикта нет.`
          : locale === 'he'
            ? `לא הושוו פעולות אחרות עבור ${hand}, ולכן אין הכרעה.`
            : `No other action was compared for ${hand}, so there is no verdict.`;
    }
  } else if (claim.strength === 'insufficient') {
    if (claim.reasonCode === 'insufficient_samples') {
      const nStr = bidiLtr(`n=${facts.sampleSize ?? 0}`);
      layer1Rule =
        locale === 'ru'
          ? `Пока недостаточно данных (${nStr}), чтобы делать вывод по ${hand}.`
          : locale === 'he'
            ? `עדיין אין מספיק נתונים (${nStr}) כדי לקבוע מסקנה על ${hand}.`
            : `Not enough evidence yet (${nStr}) to call a clear edge with ${hand}.`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `Для этого спота с ${hand} нет надёжной оценки.`
          : locale === 'he'
            ? `אין הערכה אמינה לספוט הזה עם ${hand}.`
            : `No verified solver answer is available for ${hand} in this spot.`;
    }
  } else if (claim.strength === 'close') {
    if (voice === 'blunt') {
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} это близкий выбор: ${best} и ${chosen} почти равны (разница ${gapStr}).`
          : locale === 'he'
            ? `עם ${hand} זו החלטה צמודה: ${best} ו-${chosen} כמעט שווים (פער ${gapStr}).`
            : `Close spot with ${hand}: ${best} and ${chosen} are nearly identical (${gapStr} gap).`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} оба варианта рабочие: ${best} лишь слегка впереди ${chosen} на ${gapStr}.`
          : locale === 'he'
            ? `עם ${hand} שתי האפשרויות סבירות: ${best} מוביל על ${chosen} רק ב-${gapStr}.`
            : `Either line works with ${hand}: ${best} sits within ${gapStr} of ${chosen}.`;
    }
  } else if (claim.strength === 'small') {
    if (voice === 'blunt') {
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} лучше ${best}, чем ${chosen}: перевес ${gapStr}.`
          : locale === 'he'
            ? `עם ${hand} עדיף ${best} על פני ${chosen}: יתרון של ${gapStr}.`
            : `${best} beats ${chosen} with ${hand} by ${gapStr} (small edge).`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} вариант ${best} приносит на ${gapStr} больше, чем ${chosen}.`
          : locale === 'he'
            ? `עם ${hand}, הבחירה ב-${best} מוסיפה ${gapStr} לעומת ${chosen}.`
            : `With ${hand}, ${best} edges out ${chosen} by ${gapStr}.`;
    }
  } else if (claim.strength === 'clear') {
    if (voice === 'blunt') {
      layer1Rule =
        locale === 'ru'
          ? `Явный выбор с ${hand}: играйте ${best}, а не ${chosen} (потеря ${gapStr}).`
          : locale === 'he'
            ? `בחירה ברורה עם ${hand}: עדיף ${best} במקום ${chosen} (הפסד של ${gapStr}).`
            : `Clear spot with ${hand}: choose ${best} over ${chosen} (${gapStr} EV gap).`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `С ${hand} линия ${best} заметно сильнее ${chosen} и сохраняет ${gapStr}.`
          : locale === 'he'
            ? `עם ${hand}, ${best} חזק משמעותית מ-${chosen} וחוסך ${gapStr}.`
            : `With ${hand}, ${best} is clearly stronger than ${chosen}, saving ${gapStr}.`;
    }
  } else {
    // costly
    if (voice === 'blunt') {
      layer1Rule =
        locale === 'ru'
          ? `Дорогая ошибка с ${hand}: ${chosen} теряет ${gapStr} против ${best}.`
          : locale === 'he'
            ? `טעות יקרה עם ${hand}: ${chosen} מפסיד ${gapStr} לעומת ${best}.`
            : `Costly miss with ${hand}: ${chosen} gives up ${gapStr} compared to ${best}.`;
    } else {
      layer1Rule =
        locale === 'ru'
          ? `Здесь ${hand} теряет ${gapStr} при ${chosen}: переход на ${best} заметно улучшит результат.`
          : locale === 'he'
            ? `כאן ${hand} מאבד ${gapStr} עם ${chosen}: מעבר ל-${best} ישפר משמעותית את התוצאה.`
            : `${chosen} gives up ${gapStr} here with ${hand}; switching to ${best} recovers real value.`;
    }
  }

  // --- Layer 2: Why (Equity / Price / Range & Nut Driver) ---
  let layer2Why: string | null = null;
  if (depth !== 'concise') {
    const parts: string[] = [];
    if (facts.heroEquityPct !== undefined && facts.requiredEquityPct !== undefined) {
      const eq = bidiLtr(`${fmt1(facts.heroEquityPct)}%`);
      const req = bidiLtr(`${fmt1(facts.requiredEquityPct)}%`);
      parts.push(
        locale === 'ru'
          ? `Ваше эквити ${eq} против требуемых ${req} по шансам банка.`
          : locale === 'he'
            ? `האקוויטי שלך הוא ${eq} מול ${req} הנדרשים לפי יחסי הקופה.`
            : `Your hand holds ${eq} equity against the ${req} pot-odds threshold.`,
      );
    }
    if (facts.rangeAdvantageNote === 'hero') {
      parts.push(
        locale === 'ru'
          ? 'У вашего диапазона преимущество по силе на этом борде.'
          : locale === 'he'
            ? 'לטווח שלך יש יתרון כוח על הלוח הזה.'
            : 'Your range holds the overall equity lead on this board.',
      );
    } else if (facts.rangeAdvantageNote === 'villain') {
      parts.push(
        locale === 'ru'
          ? 'Диапазон оппонента сильнее зацепился за эту структуру.'
          : locale === 'he'
            ? 'הטווח של היריב התחבר טוב יותר למרקם הלוח הזה.'
            : 'The opponent range connects harder with this texture.',
      );
    }
    if (facts.nutAdvantageNote === 'hero') {
      parts.push(
        locale === 'ru'
          ? 'У вас больше натсовых комбинаций, что поддерживает крупные ставки.'
          : locale === 'he'
            ? 'יש לך יותר ידי נאטס, מה שתומך בהימורים גדולים יותר.'
            : 'You hold more nutted combos, supporting polarized pressure.',
      );
    } else if (facts.nutAdvantageNote === 'villain') {
      parts.push(
        locale === 'ru'
          ? 'У оппонента больше натсов, поэтому важно контролировать банк.'
          : locale === 'he'
            ? 'ליריב יש יותר נאטס, ולכן כדאי לשמור על גודל קופה מבוקר.'
            : 'The opponent holds more nutted hands, favoring tighter pot control.',
      );
    }
    if (facts.bestActionFreqPct !== undefined && claim.allowedToStatePreference) {
      const freq = bidiLtr(`${Math.round(facts.bestActionFreqPct)}%`);
      parts.push(
        locale === 'ru'
          ? `Модель выбирает ${best} в ${freq} случаев.`
          : locale === 'he'
            ? `המודל בוחר ב-${best} ב-${freq} מהמקרים.`
            : `The baseline chooses ${best} at ${freq} frequency here.`,
      );
    }
    if (parts.length > 0) {
      layer2Why = parts.join(' ');
    }
  }

  // --- Layer 3: Concrete Blocker / Combo Example ---
  let layer3Example: string | null = null;
  if (depth === 'deep' && facts.blockerExample) {
    layer3Example =
      locale === 'ru'
        ? `Пример блокеров: ${facts.blockerExample}`
        : locale === 'he'
          ? `דוגמת בלוקרים: ${facts.blockerExample}`
          : `Blocker note: ${facts.blockerExample}`;
  }

  return deepFreeze({
    strength: claim.strength,
    tier: claim.tier,
    layer1Rule,
    layer2Why,
    layer3Example,
  });
}

/**
 * NL §3.2 #2: Narrates a full hand street by street in plain words (EN / RU / HE).
 */
export function realizeHandStory(facts: HandStoryFacts, locale: NarrativeLocale): string {
  const heroCardsStr = bidiLtr(facts.heroCards.map(formatCardToken).join(' '));
  const intro =
    locale === 'ru'
      ? `Вы на ${bidiLtr(facts.heroPosition)} с ${heroCardsStr}.`
      : locale === 'he'
        ? `אתה בעמדת ${bidiLtr(facts.heroPosition)} עם ${heroCardsStr}.`
        : facts.heroPosition === 'BTN'
          ? `You held ${heroCardsStr} on the ${bidiLtr(facts.heroPosition)}.`
          : `You held ${heroCardsStr} in ${bidiLtr(facts.heroPosition)}.`;

  const actionVerb = (
    a: HandStoryFacts['actions'][number]['action'],
    isHero: boolean,
    amt?: number,
  ): string => {
    const amtStr = amt !== undefined && amt > 0 ? ` ${bidiLtr(`${fmt1(amt)} bb`)}` : '';
    if (locale === 'ru') {
      if (a === 'fold') return isHero ? 'сфолдили' : 'сфолдил';
      if (a === 'check') return isHero ? 'чекнули' : 'чекнул';
      if (a === 'call') return isHero ? `заколлили${amtStr}` : `заколлил${amtStr}`;
      if (a === 'bet') return isHero ? `поставили${amtStr}` : `поставил${amtStr}`;
      if (a === 'raise') return isHero ? `сделали рейз${amtStr}` : `сделал рейз${amtStr}`;
      return isHero ? `пошли в олл-ин${amtStr}` : `пошёл в олл-ин${amtStr}`;
    }
    if (locale === 'he') {
      if (a === 'fold') return isHero ? 'קיפלת' : 'קיפל';
      if (a === 'check') return isHero ? 'עשית צ׳ק' : 'צ׳ק';
      if (a === 'call') return isHero ? `השווית${amtStr}` : `השווה${amtStr}`;
      if (a === 'bet') return isHero ? `הימרת${amtStr}` : `הימר${amtStr}`;
      if (a === 'raise') return isHero ? `העלית${amtStr}` : `העלה${amtStr}`;
      return isHero ? `הלכת אול-אין${amtStr}` : `הלך אול-אין${amtStr}`;
    }
    if (a === 'fold') return 'folded';
    if (a === 'check') return 'checked';
    if (a === 'call') return `called${amtStr}`;
    if (a === 'bet') return `bet${amtStr}`;
    if (a === 'raise') return `raised${amtStr}`;
    return `moved all-in${amtStr}`;
  };

  const streets: Array<'preflop' | 'flop' | 'turn' | 'river'> = ['preflop', 'flop', 'turn', 'river'];
  const sentences: string[] = [intro];

  for (const st of streets) {
    const stActs = facts.actions.filter((a) => a.street === st);
    if (stActs.length === 0) continue;
    const summary = stActs
      .map((a, idx) => {
        const who = a.isHero
          ? locale === 'ru'
            ? 'Вы'
            : locale === 'he'
              ? 'אתה'
              : st === 'preflop' && idx === 0
                ? 'You'
                : 'you'
          : bidiLtr(a.actor);
        return `${who} ${actionVerb(a.action, a.isHero, a.amountBb)}`;
      })
      .join(', ');

    if (st === 'preflop') {
      sentences.push(`${summary}.`);
    } else if (st === 'flop' && facts.board.length >= 3) {
      const flopStr = formatBoardRun(facts.board.slice(0, 3));
      sentences.push(
        locale === 'ru'
          ? `На флопе ${flopStr}: ${summary}.`
          : locale === 'he'
            ? `בפלופ ${flopStr}: ${summary}.`
            : `On ${flopStr}: ${summary}.`,
      );
    } else if (st === 'turn' && facts.board.length >= 4) {
      const turnStr = bidiLtr(formatCardToken(facts.board[3]!));
      sentences.push(
        locale === 'ru'
          ? `Тёрн ${turnStr}: ${summary}.`
          : locale === 'he'
            ? `בטרן ${turnStr}: ${summary}.`
            : `Turn ${turnStr}: ${summary}.`,
      );
    } else if (st === 'river' && facts.board.length >= 5) {
      const riverStr = bidiLtr(formatCardToken(facts.board[4]!));
      sentences.push(
        locale === 'ru'
          ? `Ривер ${riverStr}: ${summary}.`
          : locale === 'he'
            ? `בריבר ${riverStr}: ${summary}.`
            : `River ${riverStr}: ${summary}.`,
      );
    }
  }

  return sentences.join(' ');
}
