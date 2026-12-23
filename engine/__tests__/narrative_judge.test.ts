import { describe, expect, it } from 'vitest';
import { emptyCall, handLine, judgePreflop, judgementLine, teacherText } from '../narrative/judge';
import type { PreflopVerdictAction, PreflopVerdictInput } from '../personal-strategy/preflop-verdict';

const BTN_FIRST_IN_HU: PreflopVerdictAction[] = [{ positionLabel: 'BTN', type: 'fold' }];
const sixMaxButton = (type: PreflopVerdictAction['type']): PreflopVerdictAction[] => [
  { positionLabel: 'UTG', type: 'fold' },
  { positionLabel: 'HJ', type: 'fold' },
  { positionLabel: 'CO', type: 'fold' },
  { positionLabel: 'BTN', type },
];

const judge = (
  actions: PreflopVerdictAction[],
  heroCards: [string, string],
  seatCount: PreflopVerdictInput['seatCount'] = 2,
) =>
  judgePreflop({
    actions,
    decisionIndex: actions.length - 1,
    seatCount,
    stackBb: 100,
    heroCards,
    format: 'cash_norake',
  });

describe('the teacher judge, before the flop', () => {
  it('calls folding 72o heads-up easy', () => {
    const j = judge(BTN_FIRST_IN_HU, ['7s', '2h'])!;
    expect(j.kind).toBe('obvious_followed');
    expect(judgementLine(j, 'en')).toBe('Easy fold.');
  });

  it('gives one direct line when an easy hand is played the other way', () => {
    const j = judge([{ positionLabel: 'BTN', type: 'fold' }], ['As', 'Ah'])!;
    expect(j.kind).toBe('obvious_not_followed');
    expect(judgementLine(j, 'en')).toBe('With \u2066AA\u2069 the baseline almost always raises here.');
  });

  it('does not call a hand on the edge of the range easy', () => {
    const j = judge(sixMaxButton('fold'), ['Ks', '5h'], 6)!;
    expect(j.kind).not.toBe('obvious_followed');
  });

  it('speaks Russian and Hebrew too', () => {
    const j = judge(BTN_FIRST_IN_HU, ['7s', '2h'])!;
    expect(judgementLine(j, 'ru')).toBe('Простой пас.');
    expect(judgementLine(j, 'he')).toBe('פולד קל.');
  });

  it('has nothing to say where the tables have no answer', () => {
    // A cold 4-bet spot is not in the trees.
    const cold: PreflopVerdictAction[] = [
      { positionLabel: 'UTG', type: 'raise' },
      { positionLabel: 'HJ', type: 'raise' },
      { positionLabel: 'CO', type: 'raise' },
      { positionLabel: 'BTN', type: 'fold' },
    ];
    expect(judge(cold, ['7s', '2h'], 6)).toBeNull();
  });
});

describe('what the judge can add about the hand', () => {
  const plain = (s: string) => s.replace(/[\u2066\u2069]/g, '');

  it('says how far down that kind of hand is played from this seat', () => {
    const j = judge(sixMaxButton('fold'), ['Ks', '5h'], 6)!;
    expect(j.line!.kind).toBe('offsuit');
    expect(j.line!.high).toBe('K');
    expect(plain(teacherText(j, 'en'))).toContain(`plays K offsuit down to ${j.line!.lowest}.`);
  });

  it('says from which seat the hand starts opening', () => {
    const j = judge(sixMaxButton('fold'), ['Ks', '5h'], 6)!;
    expect(j.opensFrom).not.toBeUndefined();
    expect(plain(teacherText(j, 'en'))).toMatch(/K5o (starts opening from|opens from any seat|does not open from any seat)/);
  });

  it('leaves an easy decision at one line', () => {
    const j = judge(BTN_FIRST_IN_HU, ['7s', '2h'])!;
    expect(teacherText(j, 'en')).toBe('Easy fold.');
  });

  it('names your hand and what the baseline does, without history or disclaimers', () => {
    const j = judge(sixMaxButton('raise'), ['Ks', '5h'], 6)!;
    const said = plain(teacherText(j, 'en'));
    expect(said).toContain('K5o');
    expect(said).not.toMatch(/Estimated|history|Hero/);
    for (const lang of ['ru', 'he'] as const) expect(teacherText(j, lang)).not.toMatch(/baseline/);
  });
});

describe('your hand on the board', () => {
  it('names the hand and its draws', () => {
    expect(handLine(['Ah', 'Kd'], ['As', '7h', '2c'], 'en')).toBe('You have top pair.');
    expect(handLine(['Ah', '5h'], ['Kh', '7h', '2c'], 'en')).toBe('You have no pair, with a flush draw.');
    expect(handLine(['9c', '8d'], ['7h', '6s', '2c'], 'ru')).toContain('стрит-дро');
    expect(handLine(['Ah', 'Kd'], [], 'en')).toBeNull();
  });

  it('flags a call of a big bet only when there was nothing to call with', () => {
    const big = { toCallMilliBb: 4000, potMilliBb: 10000 };
    expect(emptyCall(['4c', '3d'], ['As', 'Kh', '9s'], big)).toBe(true);
    expect(emptyCall(['4c', '3d'], ['As', 'Kh', '9s'], { toCallMilliBb: 1000, potMilliBb: 10000 })).toBe(false);
    expect(emptyCall(['Qc', 'Jd'], ['7s', '4h', '2s'], big)).toBe(false); // two overcards
    expect(emptyCall(['4s', '3s'], ['As', 'Ks', '9d'], big)).toBe(false); // flush draw
    expect(emptyCall(['4c', '3d'], ['Ah', '3h', '9s'], big)).toBe(false); // a pair
  });
});
