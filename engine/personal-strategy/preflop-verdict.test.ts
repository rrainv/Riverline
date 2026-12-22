import { describe, expect, it } from 'vitest';
import { queryMultidimensionalPreflop } from './preflop-interpolator';
import { BASELINE_CLOSE_MIN_PCT } from '../baseline-band';
import { buildPreflopVerdict, handClassOfCards, type PreflopVerdictAction } from './preflop-verdict';

const f = (positionLabel: string): PreflopVerdictAction => ({ positionLabel, type: 'fold' });
const raise = (positionLabel: string, bb: number): PreflopVerdictAction => ({
  positionLabel,
  type: 'raise',
  amountToMilliBb: bb * 1000,
});
const call = (positionLabel: string): PreflopVerdictAction => ({ positionLabel, type: 'call' });

describe('handClassOfCards', () => {
  it('names pairs, suited and offsuit hands high card first', () => {
    expect(handClassOfCards(['As', 'Kd'])).toBe('AKo');
    expect(handClassOfCards(['Ks', 'As'])).toBe('AKs');
    expect(handClassOfCards(['7h', '7d'])).toBe('77');
    expect(handClassOfCards(['9c', 'Tc'])).toBe('T9s');
  });
  it('returns null for malformed cards', () => {
    expect(handClassOfCards(['Xs', 'Kd'])).toBeNull();
    expect(handClassOfCards(['', 'Kd'])).toBeNull();
  });
});

describe('buildPreflopVerdict', () => {
  it('reads the raise-first-in baseline for the button', () => {
    const actions = [f('UTG'), f('HJ'), f('CO'), raise('BTN', 2.5)];
    const v = buildPreflopVerdict({ actions, decisionIndex: 3, seatCount: 6, stackBb: 100, heroCards: ['As', 'Kd'] });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    const direct = queryMultidimensionalPreflop({
      tableSize: 6,
      stackDepthBb: 100,
      spotClass: 'preflop_rfi',
      position: 'BTN',
      openerPosition: null,
      openSizeBb: null,
      threeBetSizeBb: null,
      limpersCount: 0,
      poolStyle: 'standard',
    });
    expect(v.spotClass).toBe('preflop_rfi');
    expect(v.handClass).toBe('AKo');
    expect(v.mix).toEqual(direct.frequencies.AKo);
    expect(v.played).toBe('raise');
    expect(v.playedBaselinePct).toBeCloseTo(direct.frequencies.AKo!.raise * 100, 0);
    expect(v.tier).toBe('estimated');
    expect(v.band).toBe('close');
  });

  it('classifies the big blind facing a button open and keeps the opener', () => {
    const actions = [f('UTG'), f('HJ'), f('CO'), raise('BTN', 2.5), f('SB'), call('BB')];
    const v = buildPreflopVerdict({ actions, decisionIndex: 5, seatCount: 6, stackBb: 100, heroCards: ['Kh', '9s'] });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    expect(v.spotClass).toBe('preflop_facing_open');
    expect(v.openerPosition).toBe('BTN');
    expect(v.handClass).toBe('K9o');
    expect(v.played).toBe('call');
  });

  it('treats the opener facing a three-bet as facing_3bet', () => {
    const actions = [f('UTG'), f('HJ'), f('CO'), raise('BTN', 2.5), raise('SB', 9), f('BB'), call('BTN')];
    const v = buildPreflopVerdict({ actions, decisionIndex: 6, seatCount: 6, stackBb: 100, heroCards: ['Qs', 'Qd'] });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    expect(v.spotClass).toBe('preflop_facing_3bet');
    expect(v.openerPosition).toBeNull();
  });

  it('counts limpers and uses the limp spot class', () => {
    const actions = [call('UTG'), call('HJ'), raise('CO', 4)];
    const v = buildPreflopVerdict({ actions, decisionIndex: 2, seatCount: 6, stackBb: 100, heroCards: ['Ah', 'Qh'] });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    expect(v.spotClass).toBe('preflop_facing_limp');
    expect(v.limpersCount).toBe(2);
  });

  it('notes callers it ignores when facing an open with callers behind the opener', () => {
    const actions = [raise('UTG', 3), call('HJ'), call('CO'), raise('BTN', 12)];
    const v = buildPreflopVerdict({ actions, decisionIndex: 3, seatCount: 6, stackBb: 100, heroCards: ['Ac', 'Ad'] });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    expect(v.spotClass).toBe('preflop_facing_open');
    expect(v.callersIgnored).toBe(2);
  });

  it('refuses spots the anchors do not model instead of guessing', () => {
    const coldThreeBet = [raise('UTG', 3), raise('HJ', 10), call('CO')];
    expect(
      buildPreflopVerdict({ actions: coldThreeBet, decisionIndex: 2, seatCount: 6, stackBb: 100, heroCards: ['Jh', 'Jd'] }),
    ).toEqual({ status: 'unsupported', reason: 'cold_three_bet' });
    expect(
      buildPreflopVerdict({ actions: [f('UTG')], decisionIndex: 5, seatCount: 6, stackBb: 100, heroCards: ['Jh', 'Jd'] }),
    ).toEqual({ status: 'unsupported', reason: 'bad_input' });
  });

  it('bands a play the baseline almost never makes as far', () => {
    const v = buildPreflopVerdict({
      actions: [raise('UTG', 3)],
      decisionIndex: 0,
      seatCount: 6,
      stackBb: 100,
      heroCards: ['7h', '2d'],
    });
    expect(v.status).toBe('ready');
    if (v.status !== 'ready') return;
    expect(v.handClass).toBe('72o');
    expect(v.playedBaselinePct).toBeLessThan(BASELINE_CLOSE_MIN_PCT);
    expect(v.band).toBe('far');
  });
});
