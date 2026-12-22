import { describe, expect, it } from 'vitest';
import { judgePreflop, judgementLine } from '../narrative/judge';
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
      { positionLabel: 'BTN', type: 'fold' },
    ];
    expect(judge(cold, ['7s', '2h'], 6)).toBeNull();
  });
});
