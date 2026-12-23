/**
 * Sentences for a decision that can only be compared by how often the baseline plays it. No preference is
 * claimed: a rare action may be worth as much as a common one.
 */
import { insightLines } from './judge';
import type { BaselineBand } from '../baseline-band';
import type { BaselineActionFact, BaselineMixFact, DecisionFacts, NarrativeLocale } from './facts';

/** Below this share for the most frequent action, the baseline is said to mix. */
const DOMINANT_PCT = 60;

type Text = Record<NarrativeLocale, string>;

const iso = (s: string): string => `\u2066${s}\u2069`;
const pct = (v: number): string => iso(`${Math.round(v)}%`);
const bb = (v: number): string => iso(`${v.toFixed(1)} bb`);

const WORDS: Record<BaselineActionFact['kind'], Text> = {
  fold: { en: 'fold', ru: 'пас', he: 'פולד' },
  check: { en: 'check', ru: 'чек', he: "צ'ק" },
  call: { en: 'call', ru: 'колл', he: 'קול' },
  call_or_check: { en: 'call or check', ru: 'колл или чек', he: "קול או צ'ק" },
  bet: { en: 'bet', ru: 'бет', he: 'בט' },
  raise: { en: 'raise', ru: 'рейз', he: 'רייז' },
  all_in: { en: 'all-in', ru: 'олл-ин', he: 'אול-אין' },
};

const BANDS: Record<BaselineBand, Text> = {
  close: { en: 'close to its mix', ru: 'это близко к её миксу', he: 'קרוב לתמהיל שלו' },
  differs: { en: 'differs from its mix', ru: 'это расходится с её миксом', he: 'שונה מהתמהיל שלו' },
  far: { en: 'far from its mix', ru: 'это далеко от её микса', he: 'רחוק מהתמהיל שלו' },
};

const STREETS: Record<DecisionFacts['street'], Text> = {
  preflop: { en: 'before the flop', ru: 'до флопа', he: 'לפני הפלופ' },
  flop: { en: 'on the flop', ru: 'на флопе', he: 'בפלופ' },
  turn: { en: 'on the turn', ru: 'на тёрне', he: 'בטרן' },
  river: { en: 'on the river', ru: 'на ривере', he: 'בריבר' },
};

function actionText(a: BaselineActionFact, l: NarrativeLocale): string {
  const word = WORDS[a.kind][l];
  const sized = a.amountBb !== undefined && (a.kind === 'bet' || a.kind === 'raise' || a.kind === 'all_in');
  return sized ? `${word} ${bb(a.amountBb!)}` : word;
}

function comparison(f: DecisionFacts, m: BaselineMixFact, l: NarrativeLocale): string {
  const played = actionText(m.played, l);
  const top = actionText(m.top, l);
  const isTop = m.played.kind === m.top.kind && m.played.amountBb === m.top.amountBb;
  const parts: Text[] = [
    { en: `Your action: ${played}.`, ru: `Ваш ход: ${played}.`, he: `הפעולה שלך: ${played}.` },
  ];
  if (isTop) {
    parts.push({
      en: `It is what the baseline does most often with your hand (${pct(m.playedPct)}).`,
      ru: `Это самый частый выбор базовой стратегии с этой рукой (${pct(m.playedPct)}).`,
      he: `זו הבחירה השכיחה ביותר של קו הבסיס עם היד הזו (${pct(m.playedPct)}).`,
    });
  } else {
    const band = BANDS[m.band];
    parts.push({
      en: `The baseline does this ${pct(m.playedPct)} of the time with your hand, ${band.en}. Most often it chooses ${top} (${pct(m.topPct)}).`,
      ru: `Базовая стратегия делает так с этой рукой в ${pct(m.playedPct)} случаев: ${band.ru}. Чаще всего она выбирает ${top} (${pct(m.topPct)}).`,
      he: `קו הבסיס עושה זאת עם היד הזו ב-${pct(m.playedPct)} מהמקרים, ${band.he}. לרוב הוא בוחר ב${top} (${pct(m.topPct)}).`,
    });
  }
  // The caller passes a difference only when it is larger than what the solve can be off by.
  if (f.evGapBb !== undefined && f.evGapBb > 0) {
    if (m.source === 'street_solve') {
      const gap = bb(f.evGapBb);
      parts.push({
        en: `In the baseline's model that is worth about ${gap} less than its best option.`,
        ru: `В модели базовой стратегии это примерно на ${gap} меньше лучшего варианта.`,
        he: `במודל של קו הבסיס זה שווה כ-${gap} פחות מהאפשרות הטובה ביותר.`,
      });
    } else if (m.source === 'flop_model') {
      parts.push({
        en: 'The flop model values it clearly below its best option; it is too rough to put a number on that.',
        ru: 'Модель флопа оценивает это заметно ниже лучшего варианта; для точного числа она слишком груба.',
        he: 'מודל הפלופ מעריך זאת כנמוך בבירור מהאפשרות הטובה ביותר; הוא גס מכדי לנקוב במספר.',
      });
    }
  }
  return parts.map((p) => p[l]).join(' ');
}

/** The first reason that applies, or null: no cause is invented. */
function reason(f: DecisionFacts, m: BaselineMixFact, l: NarrativeLocale): string | null {
  const facing = m.played.kind === 'call' || m.played.kind === 'fold';
  if (facing && f.heroEquityPct !== undefined && f.requiredEquityPct !== undefined && f.requiredEquityPct > 0) {
    const eq = iso(`${f.heroEquityPct.toFixed(1)}%`);
    const need = iso(`${f.requiredEquityPct.toFixed(1)}%`);
    return {
      en: `Against the opponent range you assumed, your hand has ${eq} equity and calling needs ${need}. Equity is not EV.`,
      ru: `Против принятого вами диапазона оппонента у руки ${eq} эквити, а для колла нужно ${need}. Эквити не равно EV.`,
      he: `מול טווח היריב שהנחת, ליד שלך ${eq} אקוויטי וקול דורש ${need}. אקוויטי אינו EV.`,
    }[l];
  }
  if (m.outsideRange) {
    const since = m.outsideRange.since;
    if (since) {
      return {
        en: `The baseline never plays your hand the way you did ${STREETS[since].en}, so treat the comparison with care.`,
        ru: `Базовая стратегия не играет эту руку так, как вы сыграли ${STREETS[since].ru}, поэтому сравнивайте осторожно.`,
        he: `קו הבסיס לא משחק את היד שלך כפי ששיחקת ${STREETS[since].he}, לכן יש להתייחס להשוואה בזהירות.`,
      }[l];
    }
    return {
      en: 'Your hand is outside the range the baseline would have here, so treat the comparison with care.',
      ru: 'Этой руки нет в диапазоне, с которым базовая стратегия оказалась бы здесь, поэтому сравнивайте осторожно.',
      he: 'היד שלך מחוץ לטווח שקו הבסיס היה מחזיק כאן, לכן יש להתייחס להשוואה בזהירות.',
    }[l];
  }
  if (m.sizeRead) {
    const seen = bb(m.sizeRead.observedBb);
    const tree = bb(m.sizeRead.treeBb);
    return {
      en: `Your size of ${seen} is not in the solved tree, so it was compared as ${tree}.`,
      ru: `Вашего размера ${seen} нет в решённом дереве, поэтому сравнение идёт как с ${tree}.`,
      he: `הגודל שלך, ${seen}, אינו בעץ שנפתר, לכן ההשוואה היא מול ${tree}.`,
    }[l];
  }
  if (m.topPct < DOMINANT_PCT) {
    return {
      en: `No single action dominates here: the most frequent one is only ${pct(m.topPct)}.`,
      ru: `Здесь нет одного главного действия: самое частое всего ${pct(m.topPct)}.`,
      he: `אין כאן פעולה אחת שולטת: השכיחה ביותר היא רק ${pct(m.topPct)}.`,
    }[l];
  }
  return null;
}

function certainty(m: BaselineMixFact, l: NarrativeLocale): string {
  const base: Text = {
    preflop_tables: {
      en: 'Estimated, from the solved preflop tables.',
      ru: 'Оценка: из решённых префлоп-таблиц.',
      he: 'הערכה, מתוך טבלאות הפרה-פלופ שנפתרו.',
    },
    flop_model: {
      en: 'Estimated, from the flop model, with ranges taken from the actions so far.',
      ru: 'Оценка: модель флопа, диапазоны взяты из прошлых действий.',
      he: 'הערכה, ממודל הפלופ, עם טווחים שנגזרו מהפעולות עד כה.',
    },
    street_solve: {
      en: 'Estimated: solved for ranges taken from the actions so far.',
      ru: 'Оценка: решено для диапазонов, взятых из прошлых действий.',
      he: 'הערכה: נפתר עבור טווחים שנגזרו מהפעולות עד כה.',
    },
  }[m.source];
  if (!m.callersIgnored) return base[l];
  const callers: Text = {
    en: 'Players who called before you are ignored.',
    ru: 'Игроки, заколлировавшие до вас, не учитываются.',
    he: 'שחקנים שקראו לפניך אינם נלקחים בחשבון.',
  };
  return `${base[l]} ${callers[l]}`;
}

export function realizeMix(f: DecisionFacts, m: BaselineMixFact, locale: NarrativeLocale) {
  const why = [reason(f, m, locale), ...(m.insight ? insightLines(m.insight, locale) : [])]
    .filter(Boolean)
    .join(' ');
  return { rule: comparison(f, m, locale), why: why || null, sure: certainty(m, locale) };
}
