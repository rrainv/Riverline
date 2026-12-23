import { describe, expect, it } from 'vitest';
import { plainWordsToShorthand } from './plainWords';
import {
  parseActionShorthandToken,
  tokenizeActionShorthandLine,
  validateActionShorthandToken,
} from './parseActionLine';

describe('parseActionLine shorthand grammar', () => {
  it('reads a size right after a seat', () => {
    const read = (line: string) => plainWordsToShorthand(line.split(' ')).join(' ');
    expect(read('co 2.5, btn 8, co calls. flop Kh7c2d co 5, btn 15')).toBe('co r2.5 btn r8 co c / Kh7c2d co b5 btn r15');
    expect(read('co 2.5 bb 8')).toBe('co r2.5 bb r8');
    expect(read('co 2.5 bb, btn calls')).toBe('co r2.5 btn c');
    expect(read('hero Qs Js raises 2.5, bb calls, Kh7c2d, bb checks, hero 3bb')).toBe('hero Qs Js r2.5 bb c Kh7c2d bb x hero b3');
    expect(read('co r2.5 btn r8 co c / Kh7c2d co b5 btn r15')).toBe('co r2.5 btn r8 co c / Kh7c2d co b5 btn r15');
  });

  it('parses basic action tokens case-insensitively', () => {
    expect(parseActionShorthandToken('f')).toEqual({ ok: true, kind: 'fold', canonical: 'f' });
    expect(parseActionShorthandToken('FOLD')).toEqual({ ok: true, kind: 'fold', canonical: 'f' });
    expect(parseActionShorthandToken('x')).toEqual({ ok: true, kind: 'check', canonical: 'x' });
    expect(parseActionShorthandToken('K')).toEqual({ ok: true, kind: 'check', canonical: 'x' });
    expect(parseActionShorthandToken('c')).toEqual({ ok: true, kind: 'call', canonical: 'c' });
    expect(parseActionShorthandToken('ai')).toEqual({ ok: true, kind: 'all_in', canonical: 'allin' });
    expect(parseActionShorthandToken('jam')).toEqual({ ok: true, kind: 'all_in', canonical: 'allin' });
    expect(parseActionShorthandToken('btn')).toEqual({ ok: true, kind: 'position', position: 'BTN', canonical: 'BTN' });
    expect(parseActionShorthandToken('/')).toEqual({ ok: true, kind: 'street_sep', canonical: '/' });
  });

  it('parses bet and raise sizes with optional approximate markers', () => {
    expect(parseActionShorthandToken('r2.5')).toEqual({
      ok: true,
      kind: 'raise',
      amountMilliBb: 2500,
      approximate: false,
      canonical: 'r2.5',
    });
    expect(parseActionShorthandToken('b~12')).toEqual({
      ok: true,
      kind: 'bet',
      amountMilliBb: 12000,
      approximate: true,
      canonical: 'b~12',
    });
    expect(parseActionShorthandToken('~r8.5')).toEqual({
      ok: true,
      kind: 'raise',
      amountMilliBb: 8500,
      approximate: true,
      canonical: 'r~8.5',
    });
  });

  it('normalizes suit glyphs and 10 ranks in board card tokens', () => {
    expect(parseActionShorthandToken('Q♥7♣2♥')).toEqual({
      ok: true,
      kind: 'board_cards',
      cards: ['Qh', '7c', '2h'],
      canonical: 'Qh7c2h',
    });
    expect(parseActionShorthandToken('10s')).toEqual({
      ok: true,
      kind: 'board_cards',
      cards: ['Ts'],
      canonical: 'Ts',
    });
  });

  it('rejects malformed amounts, duplicate cards, and unknown tokens cleanly', () => {
    expect(parseActionShorthandToken('r-5')).toMatchObject({ ok: false, errorCode: 'invalid_amount' });
    expect(parseActionShorthandToken('b')).toMatchObject({ ok: false, errorCode: 'invalid_amount' });
    expect(parseActionShorthandToken('AhAh')).toMatchObject({ ok: false, errorCode: 'duplicate_card' });
    expect(parseActionShorthandToken('oops')).toMatchObject({ ok: false, errorCode: 'invalid_token' });

    expect(validateActionShorthandToken('r0')).toEqual({
      valid: false,
      reasonKey: 'recorder.shorthand.errAmount',
      detail: 'r0',
    });
    expect(validateActionShorthandToken('AhAh')).toEqual({
      valid: false,
      reasonKey: 'recorder.shorthand.errCard',
      detail: 'Ah',
    });
    expect(validateActionShorthandToken('oops')).toEqual({
      valid: false,
      reasonKey: 'recorder.shorthand.errToken',
      detail: 'oops',
    });
  });

  it('tokenizes lines including tight slashes', () => {
    expect(tokenizeActionShorthandLine('f f r2.5 f c/Qh7c2h/Kd')).toEqual([
      'f',
      'f',
      'r2.5',
      'f',
      'c',
      '/',
      'Qh7c2h',
      '/',
      'Kd',
    ]);
  });
});

describe('a hand written in plain words', () => {
  const read = (line: string) => tokenizeActionShorthandLine(line).join(' ');

  it('reads English, Russian and Hebrew sentences as the same shorthand', () => {
    const want = 'btn r2.5 bb c / Qh7c2h bb x btn b4 bb f';
    expect(read('btn raises to 2.5, bb calls. Flop: Qh7c2h bb checks, btn bets 4, bb folds.')).toBe(want);
    expect(read('btn рейз до 2,5, bb колл. Флоп: Qh7c2h bb чек, btn ставит 4, bb фолд')).toBe(want);
    expect(read('btn מעלה ל-2.5, bb משווה. פלופ: Qh7c2h bb צ׳ק, btn מהמר 4, bb פולד')).toBe(want);
  });

  it('tells the unit bb from the big blind', () => {
    expect(read('btn raises 2.5 bb bb calls')).toBe('btn r2.5 bb c');
    expect(read('btn raises 2.5bb bb calls')).toBe('btn r2.5 bb c');
    expect(read('btn raises 2.5 bb calls')).toBe('btn r2.5 bb c');
    expect(read('btn raises 3 bb, sb folds')).toBe('btn r3 sb f');
  });

  it('reads a bet said as a share of the pot', () => {
    expect(read('bb checks, btn bets half pot, bb calls')).toBe('bb x btn b50% bb c');
    expect(read('btn bets 2/3 of the pot / 5d btn bets pot')).toBe('btn b67% / 5d btn b100%');
    expect(read('btn ставит 75% банка')).toBe('btn b75%');
    expect(read('btn מהמר חצי קופה')).toBe('btn b50%');
  });

  it('knows raises by name, all-in in two words, and who hero is', () => {
    expect(read('co opens 2.5, hero 3bets to 8, co goes all in, hero calls')).toBe('co r2.5 hero r8 co allin hero c');
  });

  it('reads the ways a raise is told without a size', () => {
    expect(read('co raises all in, hero calls')).toBe('co allin hero c');
    expect(read('co рейз олл-ин, hero колл')).toBe('co allin hero c');
    expect(read('CO opens for 3x, I raise it to 9')).toBe('CO r3x hero r9');
    expect(read('co min raises, hero min-raises')).toBe('co rmin hero rmin');
    expect(read('co cbets half pot')).toBe('co b50%');
    expect(read('flop Kh7c2d checks through turn 5s')).toBe('/ Kh7c2d x x / 5s');
  });

  it('reads its own output back unchanged, as the word boxes do on every word', () => {
    let tokens: readonly string[] = [];
    for (const word of 'btn raises to 2.5 bb bb calls flop Qh7c2h bb checks'.split(' ')) {
      tokens = plainWordsToShorthand([...tokens, word]);
    }
    expect(tokens.join(' ')).toBe('btn r2.5 bb c / Qh7c2h bb x');
  });

  it('leaves the short codes and anything it does not know as typed', () => {
    expect(read('f f r2.5 r~8 f f c / Qh7c2h')).toBe('f f r2.5 r~8 f f c / Qh7c2h');
    expect(read('btn r12 sb f bb c / Qh 7c 2h')).toBe('btn r12 sb f bb c / Qh 7c 2h');
    expect(read('btn raises bb dances')).toBe('btn raises bb dances');
  });
});
