/** Words people write around the action, in the three languages. They carry nothing the hand needs. */
const FILLER = new Set(
  (
    'to the a an and then with on comes is goes go for it who has have holds holding just only everyone everybody all_players preflop pre-flop ' +
    'до на и с у просто потом затем все идёт идет префлоп ' +
    'ל על עם יש רק ואז ו כולם פריפלופ'
  ).split(' '),
);

const WORDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    f: 'folds folded fold mucks фолд фолдит фолдят пас пасует пасуют падает פולד מקפל מקפלת מקפלים קיפל',
    x: 'checks checked check чек чекает צ׳ק צ\'ק צק',
    c: 'calls called call limps limp completes flats колл коллирует уравнивает лимп קול משווה השווה לימפ',
    allin: 'shoves shove jams jam all-in allin all_in оллин олл-ин олл_ин пуш пушит אולאין אול-אין אול_אין',
    '/': 'flop turn river флоп терн тёрн ривер פלופ טרן ריבר',
    hero: 'hero i me герой я меня הירו לי אני',
    btn: 'button dealer баттон кнопка באטן כפתור',
    co: 'cutoff cut-off катофф',
    hj: 'hijack хайджек',
    lj: 'lojack',
  }).flatMap(([code, words]) => words.split(' ').map((w) => [w, code])),
);

/** Words that need the number after them. */
const SIZED: Readonly<Record<string, 'b' | 'r'>> = Object.fromEntries(
  Object.entries({
    b: 'b bets bet leads c-bets c-bet cbets cbet донк конт-бет контбет бет ставит ставка ставят הימור מהמר מהמרת בט',
    r: 'r raises raised raise opens open reraises reraise re-raises re-raise 3bets 3bet 3-bets 3-bet 4bets 4bet 4-bets 4-bet рейз рейзит повышает ререйз 3бет 3-бет 4бет 4-бет опен открывает רייז מעלה העלאה 3בט 4בט',
  }).flatMap(([code, words]) => words.split(' ').map((w) => [w, code as 'b' | 'r'])),
);

/** Bets said as a share of the pot, in percent. */
const SHARES: Readonly<Record<string, number>> = {
  '1/4': 25, quarter: 25, четверть: 25, רבע: 25,
  '1/3': 33, third: 33, треть: 33, שליש: 33,
  '1/2': 50, half: 50, 'half-pot': 50, полбанка: 50, 'пол-банка': 50, половину: 50, חצי: 50,
  '2/3': 67,
  '3/4': 75,
  pot: 100, банк: 100, קופה: 100,
};
const POT_WORDS = new Set(['pot', 'of', 'the', 'банка', 'от', 'קופה', 'מהקופה', 'הקופה']);

const AMOUNT = /^(?:ל-?)?(~?\d+(?:[.,]\d+)?~?)(?:bb|бб)?$/i;
const SIZED_CODE = /^~?[br]~?\d/i;
const ACTION_CODES = new Set(['f', 'x', 'k', 'c', 'ai', 'allin']);

const SEATS = new Set('hero btn sb bb utg utg+1 lj hj co'.split(' '));
const CARDS = /^(?:(?:10|[2-9tjqka])[shdc])+$/i;

const isUnit = (word: string | undefined) => word !== undefined && /^(?:bb|бб)$/i.test(word);
const bare = (word: string) => (word === '/' ? word : word.replace(/^[,;:.()]+|[,;:.()!]+$/g, ''));

/** Whether a word, after "bb", says what the big blind did. */
function startsAction(word: string | undefined): boolean {
  if (word === undefined) return true;
  const lower = word.toLowerCase();
  const code = WORDS[lower];
  if (AMOUNT.test(word)) return true;
  return ACTION_CODES.has(lower) || SIZED[lower] !== undefined || SIZED_CODE.test(word) || (code !== undefined && ACTION_CODES.has(code));
}

/** What a size after a seat means here: a raise before the flop or facing a bet, otherwise a bet. */
function sizeAlone(said: readonly string[]): 'b' | 'r' {
  let postflop = false;
  let faced = false;
  said.forEach((word, i) => {
    const herosCard = said[i - 1] === 'hero' || (said[i - 2] === 'hero' && CARDS.test(said[i - 1]!));
    if (word === '/' || (CARDS.test(word) && !herosCard)) {
      postflop = true;
      faced = false;
    } else if (SIZED_CODE.test(word)) faced = true;
  });
  return !postflop || faced ? 'r' : 'b';
}

/**
 * Turns a hand told in plain words into the action shorthand: "btn raises to 2.5, bb calls" is
 * "btn r2.5 bb c". Short codes pass through as typed, and so does any word that is not known, so the
 * grammar can still point at it. Running it again on its own output changes nothing.
 */
export function plainWordsToShorthand(rawWords: readonly string[]): string[] {
  const joined = rawWords
    .map(bare)
    .filter(Boolean)
    .join(' ')
    .replace(/(^|\s)(all|олл|אול)\s(in|ин|אין)(?=\s|$)/gi, '$1$2_$3');
  const words = joined ? joined.split(' ') : [];
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const lower = word.toLowerCase();
    if (FILLER.has(lower)) continue;

    if (/^min-?raises?$|^мин-?рейз$/.test(lower) || (lower === 'min' && SIZED[(words[i + 1] ?? '').toLowerCase()] === 'r')) {
      out.push('rmin');
      if (lower === 'min') i += 1;
      continue;
    }
    // "checks through" between two players is a check from each.
    if ((lower === 'through' || lower === 'around') && out.at(-1) === 'x') {
      out.push('x');
      continue;
    }

    const verb = SIZED[lower];
    if (verb) {
      let next = i + 1;
      while (words[next] !== undefined && FILLER.has(words[next]!.toLowerCase())) next += 1;
      const said = (words[next] ?? '').toLowerCase();
      // "raises all in" is all in; the verb adds nothing.
      if (WORDS[said] === 'allin') continue;
      const times = /^(\d{1,2}(?:[.,]\d+)?)[xх]$/.exec(said)?.[1];
      if (verb === 'r' && times) {
        out.push(`r${times.replace(',', '.')}x`);
        i = next;
        continue;
      }
      const share = SHARES[said] ?? Number(/^(\d{1,3})%$/.exec(said)?.[1] ?? 0);
      if (verb === 'b' && share > 0) {
        out.push(`b${share}%`);
        i = next;
        while (words[i + 1] !== undefined && POT_WORDS.has(words[i + 1]!.toLowerCase())) i += 1;
        continue;
      }
      const amount = AMOUNT.exec(words[next] ?? '')?.[1];
      if (!amount) {
        out.push(word);
        continue;
      }
      out.push(`${verb}${amount.replace(',', '.')}`);
      i = next;
      if (isUnit(words[i + 1]) && !startsAction(words[i + 2])) i += 1;
      continue;
    }

    const sizedWithUnit = /^(~?[br]~?\d+(?:\.\d+)?~?)(?:bb|бб)$/i.exec(word);
    if (sizedWithUnit) {
      out.push(sizedWithUnit[1]!);
      continue;
    }
    // "co 2.5, btn 8": a size right after a seat.
    const alone = SEATS.has((out.at(-1) ?? '').toLowerCase()) ? AMOUNT.exec(word)?.[1] : undefined;
    if (alone) {
      out.push(`${sizeAlone(out)}${alone.replace(',', '.')}`);
      if (isUnit(words[i + 1]) && !startsAction(words[i + 2])) i += 1;
      continue;
    }
    out.push(WORDS[lower] ?? word);
    if (SIZED_CODE.test(word) && isUnit(words[i + 1]) && !startsAction(words[i + 2])) i += 1;
  }
  // A street name after its own separator, or two in a row, is one separator.
  return out.filter((w, i) => !(w === '/' && out[i - 1] === '/'));
}
