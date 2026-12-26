/**
 * Cards told in words or without suits: "ace king of spades" is AsKs, "pocket nines" is 9?9?, "K72 rainbow"
 * is K72r. Part of the shorthand grammar (`plainWords.ts`). A suit nobody said stays unknown.
 */

const table = (entries: Readonly<Record<string, string>>): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(entries).flatMap(([code, words]) => words.split(' ').map((w) => [w, code])));

const RANK_WORDS = table({
  A: 'ace туз туза тузом אס',
  K: 'king король короля королём королем מלך',
  Q: 'queen дама даму дамой дамы מלכה',
  J: 'jack валет валета валетом נסיך',
  T: 'ten десятка десятку десяткой десятки עשר',
  9: 'nine девятка девятку девяткой תשע',
  8: 'eight восьмёрка восьмерка восьмёрку восьмерку שמונה',
  7: 'seven семёрка семерка семёрку семерку שבע',
  6: 'six шестёрка шестерка шестёрку шестерку שש',
  5: 'five пятёрка пятерка пятёрку пятерку חמש',
  4: 'four четвёрка четверка четвёрку четверку ארבע',
  3: 'three trey тройка тройку שלוש',
  2: 'two deuce двойка двойку שתיים',
});

/** Two of a rank said with one word: "aces", "pocket nines". */
const PAIR_WORDS = table({
  A: 'aces тузы тузов тузами אסים',
  K: 'kings короли королей королями מלכים',
  Q: 'queens дам дамами מלכות',
  J: 'jacks валеты валетов валетами נסיכים',
  T: 'tens десяток десятками עשיריות',
  9: 'nines девятки девяток девятками תשיעיות',
  8: 'eights восьмёрки восьмерки восьмёрок восьмерок восьмёрками восьмерками שמיניות',
  7: 'sevens семёрки семерки семёрок семерок семёрками семерками שביעיות',
  6: 'sixes шестёрки шестерки шестёрок шестерок шестёрками шестерками שישיות',
  5: 'fives пятёрки пятерки пятёрок пятерок пятёрками пятерками חמישיות',
  4: 'fours четвёрки четверки четвёрок четверок четвёрками четверками רביעיות',
  3: 'threes тройки троек тройками שלישיות',
  2: 'twos deuces двойки двоек двойками',
});

const SUIT_WORDS = table({
  s: 'spade spades пик пики пиковый пиковая пиковую עלה עלים',
  h: 'heart hearts черв черви червей червы червовый червовая червовую לב לבבות',
  d: 'diamond diamonds бубен бубны бубей бубновый бубновая бубновую יהלום יהלומים',
  c: 'club clubs треф трефы крести крестей трефовый трефовая трефовую תלתן תלתנים',
});

type Shape = 's' | 'o' | 'r' | 'm' | '-tt';
const SHAPES = table({
  s: 'suited одномастные одномастных одномастная',
  o: 'offsuit off-suit unsuited off разномастные разномастных разномастная',
  r: 'rainbow радуга рейнбоу ריינבו',
  m: 'monotone монотон монотонный מונוטון',
  '-tt': 'two-tone twotone двухмастный',
}) as Readonly<Record<string, Shape>>;

/** Words after which two ranks are somebody's own cards, never a size. */
export const HOLDING: ReadonlySet<string> = new Set(
  'меня have has had having hold holding holds held with dealt got pocket pair с со были была был было держу имею пара пару карманные карманными карманных לי עם מחזיק זוג'.split(' '),
);
const STREET_WORDS = table({
  flop: 'flop флоп флопе פלופ',
  next: 'turn river терн тёрн терне ривер ривере טרן ריבר',
});
const JOINING = new Set('a an the and и'.split(' '));
const SAID_BETWEEN = new Set('a an the of is was comes came of : на вышел приходит пришёл пришел'.split(' '));
/** "pocket nines", "a pair of nines": what is left of the phrase once the cards are read. */
const PAIR_LEAD = new Set('pocket pair of a пара пару карманные карманными карманных זוג'.split(' '));
/** After a number, words that make it an amount and not two cards. */
const AMOUNT_AFTER = new Set('x behind left big blinds effective chips'.split(' '));

const RANK = /^(?:10|[2-9tjqka])$/i;
const RANKS_ONLY = /^(?:10|[2-9tjqka]){2,5}$/i;
const asRanks = (text: string) => text.toUpperCase().replaceAll('10', 'T');
const lowerAt = (words: readonly string[], i: number) => (words[i] ?? '').toLowerCase();
const rankAt = (words: readonly string[], i: number): string | undefined => {
  const word = lowerAt(words, i);
  // "8 of clubs": a digit is a rank when its suit follows.
  if (RANK.test(word) && lowerAt(words, i + 1) === 'of' && SUIT_WORDS[lowerAt(words, i + 2)]) return asRanks(word);
  return RANK_WORDS[word] ?? RANK_WORDS[word.replace(/^[וה]/, '')];
};

/** Ranks with no suits, written so that they can never be mistaken for an amount or an action. */
function withoutSuits(ranks: string, shape: Shape | undefined): string {
  const known = ranks.length === 2 ? (shape === 's' || shape === 'o' ? shape : '') : shape === 's' || shape === 'o' ? '' : (shape ?? '');
  if (!/^\d+$/.test(ranks) || (ranks.length === 2 && known)) return `${ranks}${known}`;
  return `${[...ranks].map((r) => `${r}?`).join('')}${known}`;
}

export function readCardWords(raw: readonly string[], startsAction: (word: string | undefined) => boolean): string[] {
  // "ace-king", "K-7-2" and "two tone" are said as one thing.
  const words = raw.flatMap((word, i) => {
    const parts = word.split(/[-–]/);
    if (parts.length < 2) {
      if (/^two$/i.test(word) && /^toned?$/i.test(raw[i + 1] ?? '')) return ['two-tone'];
      return /^toned?$/i.test(word) && /^two$/i.test(raw[i - 1] ?? '') ? [] : [word];
    }
    if (parts.every((p) => RANK_WORDS[p.toLowerCase()])) return parts;
    return parts.every((p) => RANK.test(p)) && !/^[\d-–]+$/.test(word) ? [parts.join('')] : [word];
  });
  const out: string[] = [];
  /** The last word said that was not just joining. */
  let context = '';
  let i = 0;
  const shapeAt = (at: number) => SHAPES[lowerAt(words, at)];
  const suitAfter = (at: number): { readonly suit: string; readonly next: number } | null => {
    const from = lowerAt(words, at) === 'of' ? at + 1 : at;
    const suit = SUIT_WORDS[lowerAt(words, from)];
    return suit ? { suit, next: from + 1 } : null;
  };

  /** "with 22 bb" is an amount, "with 22, bb calls" is a hand. */
  const isAmountAt = (at: number) => {
    const next = lowerAt(words, at + 1);
    return AMOUNT_AFTER.has(next) || (/^(?:bb|бб)$/.test(next) && (words[at + 2] === undefined || !startsAction(words[at + 2])));
  };
  const putCards = (cards: string) => {
    while (PAIR_LEAD.has((out.at(-1) ?? '').toLowerCase())) out.pop();
    out.push(cards);
    context = '';
  };

  while (i < words.length) {
    const word = words[i]!;
    const lower = word.toLowerCase();
    const afterStreet = STREET_WORDS[context];
    const held = HOLDING.has(context);

    // Ranks and suits in words, one after another.
    const said: { rank: string; suit: string }[] = [];
    let j = i;
    for (;;) {
      let at = j;
      while (said.length > 0 && JOINING.has(lowerAt(words, at))) at += 1;
      const suitFirst = SUIT_WORDS[lowerAt(words, at)];
      const rank = suitFirst ? rankAt(words, at + 1) : rankAt(words, at);
      if (!rank || said.length === 5) break;
      const after = suitFirst ? { suit: suitFirst, next: at + 2 } : suitAfter(at + 1);
      said.push({ rank, suit: after?.suit ?? '?' });
      j = after?.next ?? at + 1;
    }
    if (said.length > 0) {
      const shape = shapeAt(j);
      const ranks = said.map((c) => c.rank).join('');
      const suited = said.filter((c) => c.suit !== '?').length;
      const [first, second] = said;
      // "ace king of spades" gives both the suit; with three ranks it could be only the last one's.
      if (said.length === 2 && suited === 1 && second!.suit !== '?' && first!.rank !== second!.rank) first!.suit = second!.suit;
      if (suited > 0) {
        putCards(said.map((c) => `${c.rank}${c.suit}`).join(''));
        i = j;
        continue;
      }
      // One rank word alone is also a number or a name; it is a card only where a card is due.
      if (said.length > 1 ? afterStreet || held || shape || /[AKQ]/.test(ranks) : afterStreet) {
        putCards(said.length === 1 ? `${ranks}?` : withoutSuits(ranks, shape));
        i = shape ? j + 1 : j;
        continue;
      }
    }

    const two = /^(?:two|два|две|שני|שתי)$/.test(lower) ? 1 : 0;
    const pair = PAIR_WORDS[lowerAt(words, i + two)];
    if (pair && held) {
      putCards(withoutSuits(pair + pair, undefined));
      i += 1 + two;
      continue;
    }

    // "AK of spades", "98 suited", "K72 rainbow", and "with 99", which is never 99 big blinds.
    if (RANKS_ONLY.test(word) && lower !== 'at') {
      const ranks = asRanks(word);
      const suit = ranks.length === 2 && ranks[0] !== ranks[1] ? suitAfter(i + 1) : null;
      const shape = shapeAt(i + 1);
      const isAmount = /^\d+$/.test(word) && !shape && !(held && ranks.length === 2 && !isAmountAt(i)) && !afterStreet;
      if (suit || !isAmount) {
        putCards(suit ? `${ranks[0]}${suit.suit}${ranks[1]}${suit.suit}` : withoutSuits(ranks, shape));
        i = suit ? suit.next : shape ? i + 2 : i + 1;
        continue;
      }
    }
    // "flop K 7 2" and "turn K": single ranks right after the street.
    if (afterStreet && RANK.test(word)) {
      const run = words.slice(i, i + 3);
      if (afterStreet === 'flop' && run.length === 3 && run.every((w) => RANK.test(w))) {
        const shape = shapeAt(i + 3);
        putCards(withoutSuits(asRanks(run.join('')), shape));
        i += shape ? 4 : 3;
        continue;
      }
      if (afterStreet === 'next' && (/^\d+$/.test(word) || word !== lower) && !isAmountAt(i)) {
        putCards(`${asRanks(word)}?`);
        i += 1;
        continue;
      }
    }

    out.push(word);
    if (!SAID_BETWEEN.has(lower) && lower !== '') context = lower;
    i += 1;
  }
  return out;
}

export interface CardsWithoutSuits {
  /** As people say it: AKs, 99, K72. */
  readonly said: string;
  /** The same cards with suits, as an example of how to say them. */
  readonly example: string;
}

const SHAPED = /^((?:10|[2-9tjqka])[shdc?]?)+(s|o|r|m|-tt)?$/i;

/** A token that names cards and leaves out at least one suit, or null. `taken` keeps the examples apart. */
export function cardsWithoutSuits(token: string, taken: Set<string> = new Set()): CardsWithoutSuits | null {
  let ranks: { rank: string; suit: string }[];
  let shape = '';
  const bare = /^((?:10|[2-9tjqka]){2,5})(s|o|r|m|-tt)?$/i.exec(token);
  if (bare) {
    const letters = asRanks(bare[1]!);
    shape = (bare[2] ?? '').toLowerCase();
    if (/^\d+$/.test(token) || token.toLowerCase() === 'at' || (letters.length === 2 ? !/^[so]?$/.test(shape) || (shape && letters[0] === letters[1]) : /^[so]$/.test(shape))) return null;
    ranks = [...letters].map((rank) => ({ rank, suit: '?' }));
  } else {
    if (!token.includes('?') || !SHAPED.test(token)) return null;
    const marked = /^((?:[2-9tjqka][shdc?])+)(r|m|-tt)?$/i.exec(token.replaceAll('10', 'T'));
    if (!marked) return null;
    shape = (marked[2] ?? '').toLowerCase();
    ranks = marked[1]!.match(/../g)!.map((c) => ({ rank: c[0]!.toUpperCase(), suit: c[1]!.toLowerCase() }));
  }
  const suits = 'shdc';
  const paint = (turn: number) =>
    ranks.map(({ rank, suit }, i) => {
      if (suit !== '?') return `${rank}${suit}`;
      const step = shape === 's' || shape === 'm' ? 0 : shape === '-tt' ? Math.max(0, i - 1) : i;
      return `${rank}${suits[(turn + step) % 4]}`;
    });
  const free = [0, 1, 2, 3].map(paint).find((cards) => new Set(cards).size === cards.length && cards.every((c) => !taken.has(c)));
  const example = free ?? paint(0);
  for (const card of example) taken.add(card);
  return {
    said: `${ranks.map(({ rank, suit }) => (suit === '?' ? rank : '')).join('')}${shape === 's' || shape === 'o' ? shape : ''}`,
    example: example.join(''),
  };
}
