import { describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { createHandRecorderStore } from './handRecorderStore';
import { formatCompiledShorthandError } from './shorthandCompiler';

/** Six-handed, 100 bb, hero on the button until the sentence says otherwise. */
const newStore = () =>
  createHandRecorderStore({ repository: createStudyRepository(createMemoryStudyBackend()), autoLoadSaved: false });

/** Reads one line on a fresh table: what was recorded, or why not. */
function tell(line: string) {
  const store = newStore();
  store.setShorthandDraft(line);
  const read = store.applyShorthandLine();
  const { pokerState } = store.handSnapshotSignal.value;
  const seats = new Map(pokerState.players.map((p) => [p.playerId, p.position]));
  const code: Record<string, string> = { check: 'x', call: 'c', bet: 'b', raise: 'r', all_in: 'ai' };
  const actions = store.stepsSignal.value
    .flatMap((s) =>
      s.kind === 'action' && s.type !== 'fold'
        ? [`${seats.get(s.playerId)} ${code[s.type]}${s.amountToMilliBb && s.type !== 'all_in' ? s.amountToMilliBb / 1000 : ''}`]
        : [],
    )
    .join(' ');
  const detail = store.shorthandErrorDetailSignal.value;
  return {
    store,
    read,
    cards: store.heroCardsSignal.value.join(''),
    seat: seats.get('hero'),
    actions,
    board: pokerState.board.join(''),
    message: detail ? formatCompiledShorthandError(detail, t) : '',
  };
}

/** Everything in the sentence is known, so the hand is recorded. */
const READ: readonly (readonly [line: string, cards: string, seat: string, actions: string, board: string])[] = [
  ['I was in the big blind with AsQd, button raises to 6, I three bet to 20, he folds', 'AsQd', 'BB', 'BTN r6 BB r20', ''],
  ['I raise to 2.5 with KsKd, bb calls. flop ace of hearts 8 of clubs 3 of diamonds', 'KsKd', 'BTN', 'BTN r2.5 BB c', 'Ah8c3d'],
  ['I had ace king of spades on the button, co raises to 2.5, I call', 'AsKs', 'BTN', 'CO r2.5 BTN c', ''],
  ['I was dealt ace of hearts and king of diamonds in the cutoff and raised to 2.5, button calls', 'AhKd', 'CO', 'CO r2.5 BTN c', ''],
  ['I had QsJs on the button and raised to 2.5, both call. Flop Kd7c2h, both check, I bet 4, both fold', 'QsJs', 'BTN', 'BTN r2.5 SB c BB c SB x BB x BTN b4', 'Kd7c2h'],
  ['I raise to 3 on the button with AdAc, sb and bb both call', 'AdAc', 'BTN', 'BTN r3 SB c BB c', ''],
  ['I raise to 3 on the button with AdAc, small blind and big blind call', 'AdAc', 'BTN', 'BTN r3 SB c BB c', ''],
  ['I raise to 3 on the button with AdAc, both blinds call', 'AdAc', 'BTN', 'BTN r3 SB c BB c', ''],
  ['5/10 game, I have QsQh on the button. CO raises to 30, I raise to 90, CO calls', 'QsQh', 'BTN', 'CO r3 BTN r9 CO c', ''],
  ['Playing 1/2 live, co raises to $6, I call on the button with JhTh', 'JhTh', 'BTN', 'CO r3 BTN c', ''],
  ['5/10 game. BTN opens to 2.5bb, I call in the bb with 8s7s', '8s7s', 'BB', 'BTN r2.5 BB c', ''],
  ['Mike (CO) opens to 2.5, I call on the button with AhQh. Flop Qd7c2h, Mike checks, I bet 3, Mike calls', 'AhQh', 'BTN', 'CO r2.5 BTN c CO x BTN b3 CO c', 'Qd7c2h'],
  ['Dan on the cutoff raises to 2.5, I call with AhQh', 'AhQh', 'BTN', 'CO r2.5 BTN c', ''],
  ['co raises to 2.5, I call with AhQh. Flop king of diamonds, seven of clubs, deuce of hearts. co checks, I check. Turn ace of clubs', 'AhQh', 'BTN', 'CO r2.5 BTN c CO x BTN x', 'Kd7c2hAc'],
  ['I have ten nine of hearts, co raises to 2.5, I call', 'Th9h', 'BTN', 'CO r2.5 BTN c', ''],
  ['I had AK of spades, co raises to 2.5, I call', 'AsKs', 'BTN', 'CO r2.5 BTN c', ''],
  ['I had AhAd in a 1/2 game, co raised to 6, sb and I called', 'AhAd', 'BTN', 'CO r3 BTN c SB c', ''],
  ['I raise to 2.5 with AhQh, bb and sb call', 'AhQh', 'BTN', 'BTN r2.5 SB c BB c', ''],
  ['у меня туз король пик на баттоне, катофф рейз 2.5, я колл', 'AsKs', 'BTN', 'CO r2.5 BTN c', ''],
  ['у меня были туз пик и король червей, катофф открыл 2.5, я колл', 'AsKh', 'BTN', 'CO r2.5 BTN c', ''],
  ['игра 5/10, катофф рейз 30, я колл на баттоне с QsJs', 'QsJs', 'BTN', 'CO r3 BTN c', ''],
  ['я на баттоне с AsQs рейз 2.5, оба колл', 'AsQs', 'BTN', 'BTN r2.5 SB c BB c', ''],
  ['катофф рейз 2.5, я колл с AhQh. флоп король бубен, семёрка треф, двойка червей', 'AhQh', 'BTN', 'CO r2.5 BTN c', 'Kd7c2h'],
  ['היה לי אס מלך עלה, co מעלה 2.5, אני משווה', 'AsKs', 'BTN', 'CO r2.5 BTN c', ''],
  ['משחק 5/10, co מעלה 30, אני משווה עם QsJs', 'QsJs', 'BTN', 'CO r3 BTN c', ''],
  ['אני מעלה 2.5 עם QsJs, שניהם משווים', 'QsJs', 'BTN', 'BTN r2.5 SB c BB c', ''],
];

/** The words are understood but suits are missing: ask for exactly those, invent none. */
const ASKED: readonly (readonly [line: string, missing: readonly string[]])[] = [
  ['I have AKs, co raises 2.5, I call', ['AKs']],
  ['I have AK, co raises 2.5, I call', ['AK']],
  ['I have 99, co raises 2.5, I call', ['99']],
  ['I have 99', ['99']],
  ['I had ace king suited on the button, co raises to 2.5, I call', ['AKs']],
  ['co raises to 2.5, I call with pocket nines', ['99']],
  ['co raises to 2.5, I call with 98', ['98']],
  ['hero is CO with JJ, hero raises 2.2', ['JJ']],
  ['I have AhQh, co raises 2.5, I call, flop K72 rainbow, co checks', ['K72']],
  ['I have AhQh, co raises 2.5, I call, flop king seven deuce two tone', ['K72']],
  ['I have AhQh, co raises 2.5, I call, flop 972', ['972']],
  ['I have AhQh, co raises 2.5, I call, flop Kd7c2h, turn is a five', ['5']],
  ['I have AKs, co raises 2.5, I call, flop K72 rainbow', ['AKs', 'K72']],
  ['у меня 99, катофф рейз 2.5, я колл', ['99']],
  ['у меня туз король одномастные, катофф рейз 2.5, я колл', ['AKs']],
  ['катофф рейз 2.5, я колл с карманными девятками', ['99']],
  ['יש לי 99, co מעלה 2.5, אני משווה', ['99']],
];

/** Not known for sure: refused, and the answer names what is in the way. */
const REFUSED: readonly (readonly [line: string, named: readonly string[]])[] = [
  ['Mike raises to 10, I call', ['Which seat', 'Mike']],
  ['co raises to 2.5, I didn\'t call', ["didn't"]],
  ['co raises to 2.5, bb thinks forever and calls', ['thinks', 'forever']],
  ['co raises to 2.5, bb shows aces', ['shows']],
  ['co raises, I call', ['size', 'raises']],
  ['btn raises $5, bb calls', ['$5', 'blinds']],
  ['co raises to 2.5, both call', ['both']],
  ['5/10 game, co raises to 2.5, I call', ['2.5bb', '5/10']],
  ['1/3 game, co raises to 9, I call', ['1/3', 'small blind']],
  ['Not on the button, co raises 2.5, I call', ['Not']],
  ['co raises to 2.5, everyone calls', ['everyone']],
  ['I have AsAs, co raises 2.5, I call', ['AsAs']],
  ['I have 100 bb', ['100bb', 'Stacks']],
  ['btn and bb raise 9', ['and']],
  ['co raises 2.5, bb calls, flop KhKh2d', ['KhKh2d']],
  ['катофф рейз 2.5, я не колл', ['не']],
  ['Миша рейз 2.5, я колл', ['Миша']],
  ['co limps, bb wins with a flush', ['wins', 'flush']],
];

describe('hands told the way people tell them', () => {
  it.each(READ)('reads: %s', (line, cards, seat, actions, board) => {
    const got = tell(line);
    expect(got.message).toBe('');
    expect(got.read).toBe(true);
    expect({ cards: got.cards, seat: got.seat, actions: got.actions, board: got.board }).toEqual({ cards, seat, actions, board });
  });

  it.each(ASKED)('asks for the suits only: %s', (line, missing) => {
    const got = tell(line);
    expect(got.read).toBe(false);
    expect(got.store.shorthandErrorDetailSignal.value?.missingSuits?.map((m) => m.said)).toEqual(missing);
    expect(got.store.shorthandErrorDetailSignal.value?.unread).toEqual([]);
    for (const said of missing) expect(got.message).toContain(said);
  });

  it.each(REFUSED)('refuses and says why: %s', (line, named) => {
    const got = tell(line);
    expect(got.read).toBe(false);
    for (const word of named) expect(got.message).toContain(word);
  });

  it('leaves the table alone whenever a line is not read', () => {
    const before = newStore();
    for (const line of [...ASKED, ...REFUSED].map(([said]) => said)) {
      const { store } = tell(line);
      expect(store.stepsSignal.value, line).toHaveLength(0);
      expect(store.heroCardsSignal.value, line).toEqual(before.heroCardsSignal.value);
      expect(store.heroSeatIndexSignal.value, line).toBe(before.heroSeatIndexSignal.value);
    }
  });

  it('keeps the part that was read and gives back the rest to be corrected', () => {
    const { store, message } = tell('co raises to 2.5, bb thinks and calls');
    expect(store.shorthandTokensSignal.value).toEqual(['co', 'r2.5', 'bb']);
    expect(store.shorthandDraftSignal.value).toBe('thinks c');
    expect(message).toContain('Read: co r2.5 bb … c');

    store.setInputMode('shorthand');
    expect(store.shorthandTokensSignal.value).toEqual(['co', 'r2.5', 'bb']);
    store.setShorthandDraft('c');
    expect(store.applyShorthandLine()).toBe(true);
  });

  it('finishes a line once the suits it asked for are given', () => {
    const { store } = tell('I have 99, co raises 2.5, I call');
    store.setShorthandDraft(store.shorthandDraftSignal.value.replace('9?9?', '9s9h'));
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.heroCardsSignal.value).toEqual(['9s', '9h']);
    expect(store.stepsSignal.value).toHaveLength(4);
  });

  it('reads the same words typed one at a time, as the word boxes do', () => {
    for (const [line] of [...READ, ...ASKED, ['co raises to 2.5, bb and sb call']]) {
      const whole = tell(line).store;
      const boxes = newStore();
      for (const word of line.split(' ')) boxes.setShorthandTokens([...boxes.shorthandTokensSignal.value, word]);
      boxes.applyShorthandLine();
      expect(boxes.stepsSignal.value, line).toEqual(whole.stepsSignal.value);
      expect(boxes.heroCardsSignal.value, line).toEqual(whole.heroCardsSignal.value);
    }
  });

  it('goes on in the stakes the hand was started in', () => {
    const { store } = tell('5/10 game, co raises to 30, I call with AhQh');
    expect(store.blindPresetSignal.value).toBe('5/10');
    // The quick line sends the recorded actions, in big blinds, with the next words after them.
    store.setShorthandTokens([...store.handSnapshotSignal.value.shorthandTokens]);
    store.setShorthandDraft('sb folds, bb folds, flop Kh7c2d, co bets 40, I call');
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.stepsSignal.value.filter((s) => s.kind === 'action' && s.type === 'bet')).toMatchObject([{ amountToMilliBb: 4000 }]);

    store.resetHand();
    store.setShorthandDraft('co raises to 30, I call');
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.stepsSignal.value.find((s) => s.kind === 'action' && s.type === 'raise')).toMatchObject({ amountToMilliBb: 30000 });
  });

  it('marks a chip size that is not a whole tenth of a big blind as approximate', () => {
    const { store } = tell('25/50 game, co raises to 133, I call with AhQh');
    expect(store.stepsSignal.value.find((s) => s.kind === 'action' && s.type === 'raise')).toMatchObject({ amountToMilliBb: 2700, approximate: true });
  });

  it('sets the cards and the seat from a line that has no action yet', () => {
    const { store, read, cards, seat } = tell('I was in the cutoff with ace king of spades');
    expect([read, cards, seat]).toEqual([true, 'AsKs', 'CO']);
    expect(store.stepsSignal.value).toHaveLength(0);
  });
});
