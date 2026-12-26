import { cardsWithoutSuits, HOLDING, readCardWords } from './cardWords';

/** Words people write around the action, in the three languages. They carry nothing the hand needs. */
const FILLER = new Set(
  (
    'to the a an and then with on comes is goes go for it who has have had hold holds holding held was were dealt sitting just only back else behind came playing now again so when but still got cold preflop pre-flop ' +
    'до на и с со из в у просто потом затем приходит вышел открывается выходит держу имею был была было были идёт идет префлоп ' +
    'ל על עם יש היה היו הייתי מחזיק רק ואז ו פריפלופ'
  ).split(' '),
);

const WORDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    f: 'folds folded fold mucks gives_up фолд сфолдил сфолдила сфолдили сбросил сбросила сбросили сбрасываю сбрасывает сбрасывают фолжу пасую упали падают фолдит фолдят пас пасует пасуют падает פולד מקפל מקפלת מקפלים קיפל',
    x: 'checks checked check checking чек чекаю чекнул чекнула чекают чекает צ׳ק צ\'ק צק',
    c: 'calls called call limps limp limped completes completed flat flats flatted flatcalls defends defend defended floats float peels peel peeled floated колл коллировал коллировала коллирую коллируют защищаю защищает уравниваю уравнивают уравнял уравняла коллирует уравнивает лимп קול משווה משווים השווה השוו לימפ',
    allin: 'shoves shove shoved jams jam jammed all-in allin all_in оллин олл-ин олл_ин пуш пушит אולאין אול-אין אול_אין',
    '/': 'flop turn river флоп терн тёрн ривер פלופ טרן ריבר',
    hero: "hero i me i'm im i’m my we герой я меня мне הירו לי אליי אלי אני",
    btn: 'button dealer bu бтн баттон баттоне баттона кнопка кнопке кнопки באטן כפתור',
    co: 'cutoff cut-off ко катофф катоффе катоффа',
    bb: 'seat=bb бб ביג',
    sb: 'мб сб',
    utg: 'утг',
    hj: 'hijack хайджек',
    lj: 'lojack',
  }).flatMap(([code, words]) => words.split(' ').map((w) => [w, code])),
);

/** Words that need the number after them. */
const SIZED: Readonly<Record<string, 'b' | 'r'>> = Object.fromEntries(
  Object.entries({
    b: 'b bets bet leads lead led donks donk barrels barrel barreled fires fire fired stabs stab c-bets c-bet cbets cbet донк конт-бет контбет бет ставит ставка ставят поставил поставила ставлю הימור מהמר מהמרת בט',
    r: 'r raises raised raise opens open opened makes made squeezes squeeze squeezed make iso isos isolates isolate reraised reraises reraise re-raises re-raise 3bets 3bet 3-bets 3-bet 4bets 4bet 4-bets 4-bet 5bets 5bet 5-bets 5-bet 3b 4b 5b рейз 3-бечу 3-бетит 3бечу 4-бечу рейзю открылся открылась повышаю открываю открываюсь открывается зарейзил зарейзила повысил повысила открыл открыла рейзит повышает ререйз 3бет 3-бет 4бет 4-бет опен открывает רייז פותח פותחת פתח מעלה העלאה 3בט 4בט',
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
/** The whole table, or both blinds, doing one thing. */
const EVERYONE = new Set('everyone everybody all rest все остальные כולם'.split(' '));
const BLINDS = new Set('blinds блайнды הבליינדים בליינדים'.split(' '));
/** The other player, by pronoun: whoever was last named and has not folded. */
const OTHER = new Set('he she they villain opponent он она оппонент соперник הוא היא היריב'.split(' '));
/** Words before a seat that say where someone sits: "on the button", "I'm in the bb". */
const SITS = new Set("on in from at is am i'm im i’m на с со из в".split(' '));
/** Two players doing the same thing: "both call". */
const BOTH = new Set('both оба обе שניהם שתיהן'.split(' '));
const AND = new Set('and & и'.split(' '));
/** Words around the stakes: "a 5/10 game", "playing 1/2 live". */
const GAME = new Set('game games live cash nl nlh holdem stakes blinds table игра игре игру игры играем играю играл играла играли кэш стол столе блайнды משחק משחקים שיחקתי שיחקנו שולחן בליינדים בלינדים'.split(' '));
const PLAYING = new Set('we are мы אנחנו playing play played in at a an the в на с'.split(' '));
/** A "no" is never skipped and never taken for a name. */
const NOT = /^(?:not|no|never|nobody|не|ни|нет|никто|לא|אף|\p{L}+n['’]t)$/iu;
const STAKES = /^(?:stakes=)?[$€£₪]?(\d+(?:\.\d+)?)\/[$€£₪]?(\d+(?:\.\d+)?)$/;
const MONEY_WORDS = /^(?:dollars?|bucks|euros?|shekels?|доллар(?:а|ов)?|рубл(?:я|ей)|шекел(?:я|ей)|דולר|שקל(?:ים)?)$/i;
const MONEY = /^[$€£₪](?=~?\d)|(?<=\d)[$€£₪]$/g;
/** Before a seat, words that say who sits there. */
export const LEADS: ReadonlySet<string> = new Set('on in from at на с со из в'.split(' '));
const POT_WORDS = new Set(['pot', 'of', 'the', 'банка', 'от', 'קופה', 'מהקופה', 'הקופה']);

const AMOUNT = /^(?:ל-?)?(~?\d+(?:[.,]\d+)?~?)(?:bb|бб)?$/i;
const UNIT_END = /(?:bb|бб)$/i;
const SIZED_CODE = /^~?[br]~?\d/i;
const ACTION_CODES = new Set(['f', 'x', 'k', 'c', 'ai', 'allin']);

const SEATS = new Set('hero btn sb bb utg utg+1 mp lj hj co'.split(' '));
const CARDS = /^(?:(?:10|[2-9tjqka])[shdc])+$/i;

const known = (word: string): boolean => {
  const lower = word.toLowerCase();
  return (
    [WORDS, SIZED, SHARES].some((words) => words[lower] !== undefined) ||
    [FILLER, SITS, EVERYONE, BLINDS, OTHER, BOTH, AND, GAME, PLAYING, POT_WORDS, SEATS, ACTION_CODES].some((words) => words.has(lower)) ||
    NOT.test(word) ||
    CARDS.test(word) ||
    cardsWithoutSuits(word) !== null
  );
};

/** The stakes said anywhere in the line, moved to its front as one code: "stakes=5/10". */
function readStakes(words: readonly string[]): string[] {
  const at = words.findIndex((word, i) => {
    if (word.startsWith('stakes=')) return true;
    const [, small, big] = STAKES.exec(word) ?? [];
    if (!small || !big || Number(small) <= 0 || Number(small) > Number(big)) return false;
    const [before, after] = [words[i - 1], words[i + 1]].map((w) => (w ?? '').toLowerCase());
    if (GAME.has(after!) || GAME.has(before!) || before!.startsWith('play')) return true;
    // "1/2" is also half a pot, so away from the start of the line it needs a word about the game.
    return i === 0 || (SHARES[word] === undefined && !/^[1-3]\/[2-4]$/.test(word) && SIZED[before!] === undefined);
  });
  if (at < 0) return [...words];
  let from = at;
  let to = at + 1;
  while (GAME.has((words[to] ?? '').toLowerCase())) to += 1;
  while (from > 0 && (GAME.has(words[from - 1]!.toLowerCase()) || PLAYING.has(words[from - 1]!.toLowerCase()))) from -= 1;
  const [, small, big] = STAKES.exec(words[at]!)!;
  const rest = [...words.slice(0, from), ...words.slice(to)].filter(
    (word, i, all) => !/^(?:game|cash|live|nlh?|игра|игре|משחק)$/i.test(word) && !(MONEY_WORDS.test(word) && /\d$/.test(all[i - 1] ?? '')),
  );
  return [`stakes=${small}/${big}`, ...rest.map((word) => word.replace(MONEY, ''))];
}

/** A name said once with its seat, "Mike (CO)" or "Dan on the cutoff", is that seat from then on. */
function readNames(words: readonly string[]): string[] {
  const seats = new Map<string, string>();
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (/^\p{Lu}[\p{L}'’]+$/u.test(word) && !known(word) && !known(unjoined(word))) {
      let at = i + 1;
      while (/^(?:is|was|sits|sitting|on|in|at|from|the|на|в|с|из)$/i.test(words[at] ?? '')) at += 1;
      const seat = at > i + 1 ? seatOf(words[at]) : null;
      if (seat) {
        seats.set(word, seat);
        i = at;
      }
      out.push(seats.get(word) ?? word);
    } else out.push(word);
  }
  return out;
}

/** "sb and bb both call" is one action for each, "sb&bb=c"; read as one it would leave the first of them folding. */
function readTogether(words: readonly string[]): string[] {
  const out: string[] = [];
  const who = (word: string | undefined) => (WORDS[(word ?? '').toLowerCase()] === 'hero' ? 'hero' : seatOf(word));
  for (let i = 0; i < words.length; i += 1) {
    // "raises 3 bb and sb calls": that bb is the size's unit.
    if (isUnit(words[i]) && (AMOUNT.test(words[i - 1] ?? '') || SIZED_CODE.test(words[i - 1] ?? ''))) {
      out.push(words[i]!);
      continue;
    }
    const named: string[] = [];
    let together = false;
    let next = i;
    for (let seat = who(words[next]); seat; seat = who(words[next])) {
      named.push(seat);
      next += 1;
      if (AND.has((words[next] ?? '').toLowerCase()) && who(words[next + 1])) {
        together = true;
        next += 1;
      } else if ((words[next] ?? '').startsWith('ו') && who(words[next])) together = true;
    }
    if (BOTH.has((words[next] ?? '').toLowerCase())) {
      together = true;
      next += 1;
    }
    const code = WORDS[(words[next] ?? '').toLowerCase()] ?? words[next] ?? '';
    if (named.length > 1 && together && /^[fxc]$/.test(code)) {
      out.push(`${named.join('&')}=${code}`);
      i = next;
    } else out.push(words[i]!);
  }
  return out;
}

const isUnit = (word: string | undefined) => word !== undefined && /^(?:bb|бб)$/i.test(word);
const bare = (word: string) => (word === '/' ? word : word.replace(/^[,;:.()]+|[,;:.()!]+$/g, ''));

/** Hebrew joins "in", "the" and "and" to the word after them. */
const unjoined = (word: string) => word.replace(/^[בהו]-?/, '');

/** The seat code a word names, if it names one. */
function seatOf(word: string | undefined): string | null {
  const lower = (word ?? '').toLowerCase();
  const code = WORDS[lower] ?? WORDS[unjoined(lower)] ?? (SEATS.has(unjoined(lower)) ? unjoined(lower) : lower);
  return code !== 'hero' && SEATS.has(code) ? code : null;
}

/** The last seat named that is not hero's and has not folded. */
function otherSeat(said: readonly string[]): string | null {
  const gone = new Set(said.filter((_, i) => said[i + 1] === 'f').map((w) => w.toLowerCase()));
  // After "btn and bb call", "he" could be either.
  const latest = [...said].reverse();
  if (latest.find((w) => w.includes('&') || seatOf(w) !== null)?.includes('&')) return null;
  return latest.find((w) => seatOf(w) !== null && !gone.has(w.toLowerCase())) ?? null;
}

/** Whether a word is a bet or raise that needs its size said. */
export function needsSize(word: string): boolean {
  return SIZED[word.toLowerCase()] !== undefined;
}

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
    .flatMap((word, i) => {
      // "Hero SB, 7h7s": a seat said right after hero, with nothing between, is hero's.
      if (WORDS[word.toLowerCase()] === 'hero' && seatOf(bare(rawWords[i + 1] ?? ''))) return [word, 'at'];
      // "2.5, bb calls": after a comma, bb is the seat and not the unit.
      if (/^bb\b/i.test(word) && /\d[,;.]$/.test(rawWords[i - 1] ?? '')) return ['seat=bb'];
      // "hero (BTN)" says where hero sits.
      const aside = /^\(([^()]+)\)[,.;:]?$/.exec(word)?.[1];
      return seatOf(aside) ? ['at', aside!] : [word];
    })
    .map(bare)
    .filter(Boolean)
    .join(' ')
    .replace(/(^|\s)(all|олл|אול)\s(in|ин|אין)(?=\s|$)/gi, '$1$2_$3')
    .replace(/(^|\s)ו(?=ה?(?:ביג|סמול) בליינד)/g, '$1and ')
    .replace(/(^|\s)(?:big blind|больш(?:ой|ом|ого) блайнд[еа]?|ה?ביג בליינד)(?=\s|$)/gi, '$1bb')
    .replace(/(^|\s)ב(?:ביג|סמול) בליינד(?=\s|$)/g, (m, lead: string) => `${lead}at ${m.includes('ביג') ? 'bb' : 'sb'}`)
    .replace(/(^|\s)under the gun(?=\s|$)/gi, '$1at utg')
    .replace(/(^|\s)(three|four|five)[- ]bet(s?)(?=\s|$)/gi, (_, lead: string, n: string, s: string) => `${lead}${n.toLowerCase() === 'three' ? 3 : n.toLowerCase() === 'four' ? 4 : 5}bet${s}`)
    .replace(/(^|\s)(?:\d+[- ]?max|limped pot|heads[- ]up)(?=\s|$)/gi, '$1')
    .replace(/(^|\s)(?:small blind|мал(?:ый|ом|ого) блайнд[еа]?|ה?סמול בליינד)(?=\s|$)/gi, '$1sb')
    .replace(/(^|\s)(?:cut off|кат офф?|ה?קאט אוף)(?=\s|$)/gi, '$1co')
    .replace(/(^|\s)בקאט אוף(?=\s|$)/g, '$1at co')
    .replace(/(^|\s)(?:defend|defended|defending) (?:my |the )?(bb|sb)(?=\s|$)/gi, '$1at $2 call')
    .replace(/\s+/g, ' ')
    .replace(/(^|\s)at at(?=\s)/g, '$1at')
    .trim();
  const words = joined ? readTogether(readNames(readCardWords(readStakes(joined.split(' ')), startsAction))) : [];
  // With the stakes said, sizes are in chips, and one said in big blinds keeps its unit.
  const unit = words[0]?.startsWith('stakes=') ? 'bb' : '';
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const joinedOn = words[i]!.toLowerCase();
    const says = (w: string) => WORDS[w] !== undefined || SIZED[w] !== undefined || BLINDS.has(w) || BOTH.has(w);
    // "and calls", "the button" in Hebrew are one word each.
    const word = /^[הו]/.test(joinedOn) && !says(joinedOn) && says(unjoined(joinedOn)) ? unjoined(joinedOn) : words[i]!;
    const lower = word.toLowerCase();
    // "hero is co", "I raise from the button": where hero sits. After anyone else it just names the seat.
    if (SITS.has(lower) || lower.startsWith('ב')) {
      const at = lower.startsWith('ב') ? i : i + (/^(?:the|a)$/i.test(words[i + 1] ?? '') ? 2 : 1);
      const seat = seatOf(words[at]);
      if (seat) {
        const me = WORDS[lower] === 'hero' || [...out].reverse().find((w) => w === 'hero' || seatOf(w) !== null) === 'hero';
        if (WORDS[lower] === 'hero') out.push('hero');
        out.push(me ? `hero=${seat}` : seat);
        i = at;
        continue;
      }
    }
    if (BOTH.has(lower)) {
      if (BLINDS.has((words[i + 1] ?? '').toLowerCase())) continue;
      const code = WORDS[(words[i + 1] ?? '').toLowerCase()] ?? words[i + 1] ?? '';
      if (/^[fxc]$/.test(code)) {
        // "we both check" is hero and the other one.
        if (out.at(-1) === 'hero') out.pop();
        out.push(`both=${code}`);
        i += 1;
        continue;
      }
    }
    if (EVERYONE.has(lower) || BLINDS.has(lower)) {
      if (BLINDS.has(lower) && BOTH.has((words[i + 1] ?? '').toLowerCase())) words.splice(i + 1, 1);
      const next = words[i + 1]?.toLowerCase() === 'else' ? i + 2 : i + 1;
      const code = WORDS[(words[next] ?? '').toLowerCase()] ?? '';
      const goesOn = /^(?:to|до|עד|אליי|אלי)$/i.test(words[next + 1] ?? '') || /^(?:around|back) to$/i.test(words.slice(next + 1, next + 3).join(' '));
      if (BLINDS.has(lower) && ACTION_CODES.has(code)) out.push('sb', code, 'bb', code);
      else if (code === 'f' && !goesOn) out.push('f*');
      else if (code !== 'f' && code !== 'x') {
        out.push(word);
        continue;
      }
      i = /^(?:around|back)$/i.test(words[next + 1] ?? '') ? next + 1 : next;
      continue;
    }
    if (OTHER.has(lower)) {
      out.push(otherSeat(out) ?? word);
      continue;
    }
    // "folds to me": the seats in between fold by themselves when the next one is named.
    if (WORDS[lower] === 'f' && !SEATS.has((out.at(-1) ?? '').toLowerCase())) {
      const rest = words.slice(i + 1, i + 3).join(' ').toLowerCase();
      if (/^(?:to|до|עד|אליי|אלי)(?:\s|$)/.test(rest)) continue;
      if (/^(?:around|back|it) to$/.test(rest)) {
        i += 1;
        continue;
      }
      if (/^around(?:\s|$)/.test(rest)) {
        out.push('f*');
        i += 1;
        continue;
      }
    }
    // The word boxes read a line as it is typed: "have" at its end still has to tell "99" from a size of 99, "on" that
    // a seat is hero's, and
    // "and" between two seats that both of them do what comes next.
    const last = words.slice(i + 1).every((w) => /^(?:the|a|an)$/i.test(w));
    if (last && (LEADS.has(lower) || (HOLDING.has(lower) && (FILLER.has(lower) || WORDS[lower] === 'hero')))) {
      out.push(lower);
      continue;
    }
    const saidByHero = out.at(-1) === 'hero';
    if (
      AND.has(lower) &&
      (saidByHero || seatOf(out.at(-1)) !== null) &&
      (last || !(startsAction(words[i + 1]) || (saidByHero && WORDS[words[i + 1]!.toLowerCase()] === 'hero')))
    ) {
      out.push('and');
      continue;
    }
    if (POT_WORDS.has(lower) && /^b\d+%$/.test(out.at(-1) ?? '')) continue;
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
      while (words[next] !== undefined && (FILLER.has(words[next]!.toLowerCase()) || SITS.has(words[next]!.toLowerCase()) || /^(?:it|его)$/i.test(words[next]!))) next += 1;
      // "opens from the co to 2.5", "I open utg 2.5": the seat stands between the verb and its size.
      const seat = seatOf(words[next]);
      if (seat && AMOUNT.test(words.slice(next + 1).find((w) => !FILLER.has(w.toLowerCase())) ?? '')) {
        const last = [...out].reverse().find((w) => w === 'hero' || seatOf(w) !== null);
        out.push(last === 'hero' ? `hero=${seat}` : seat);
        next += 1;
        while (words[next] !== undefined && FILLER.has(words[next]!.toLowerCase())) next += 1;
      }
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
      i = next;
      const nextIsUnit = isUnit(words[i + 1]) && !startsAction(words[i + 2]);
      out.push(`${verb}${amount.replace(',', '.')}${nextIsUnit || UNIT_END.test(words[next]!) ? unit : ''}`);
      if (nextIsUnit) i += 1;
      continue;
    }

    const sizedWithUnit = /^(~?[br]~?\d+(?:\.\d+)?~?)(?:bb|бб)$/i.exec(word);
    if (sizedWithUnit) {
      out.push(`${sizedWithUnit[1]!}${unit}`);
      continue;
    }
    // "co 2.5, btn 8": a size right after a seat.
    const alone = SEATS.has((out.at(-1) ?? '').toLowerCase()) ? AMOUNT.exec(word)?.[1] : undefined;
    // "I have 100 bb" is a stack, not a raise.
    if (alone && HOLDING.has((words[i - 1] ?? '').toLowerCase())) {
      const nextIsUnit = isUnit(words[i + 1]) && (words[i + 2] === undefined || !startsAction(words[i + 2]));
      out.push(`${alone}bb?`);
      if (nextIsUnit) i += 1;
      continue;
    }
    if (alone) {
      const nextIsUnit = isUnit(words[i + 1]) && !startsAction(words[i + 2]);
      out.push(`${sizeAlone(out)}${alone.replace(',', '.')}${nextIsUnit || UNIT_END.test(word) ? unit : ''}`);
      if (nextIsUnit) i += 1;
      continue;
    }
    out.push(WORDS[lower] ?? word);
    if (SIZED_CODE.test(word) && isUnit(words[i + 1]) && !startsAction(words[i + 2])) {
      out[out.length - 1] += unit;
      i += 1;
    }
  }
  // A street name after its own separator, or two in a row, is one separator.
  // Hero named and then another seat: hero was only being introduced.
  return out.filter((w, i) => !(w === '/' && out[i - 1] === '/') && !(w === 'hero' && seatOf(out[i + 1]) !== null));
}
