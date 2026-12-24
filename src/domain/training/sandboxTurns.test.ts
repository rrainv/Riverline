import { describe, expect, it } from 'vitest';
import { createSandboxStore } from './sandboxStore';

const fresh = () => {
  const s = createSandboxStore();
  s.loadPreset('multiway-wet-flop');
  return s;
};

describe('sandbox turn order', () => {
  it('ignores a repeated bet until the villain has answered', () => {
    const s = fresh();
    for (let i = 0; i < 20; i += 1) s.submitHeroAction('bet_33');
    expect(s.actionsSignal.value).toHaveLength(1);
    expect(s.bettingSignal.value).toMatchObject({ canCheckOrBet: false, canCall: false, canStepVillain: true });
  });

  it('never records a call with nothing to call, or anything after a fold', () => {
    const s = fresh();
    s.submitHeroAction('call');
    s.submitHeroAction('fold');
    expect(s.actionsSignal.value).toHaveLength(0);
    s.submitHeroAction('bet_75');
    s.stepVillainBot();
    s.loadPreset('multiway-wet-flop');
    expect(s.actionsSignal.value).toHaveLength(0);
  });

  it('stays consistent however the buttons are hammered', () => {
    const s = fresh();
    const kinds = ['bet_75', 'call', 'check', 'fold', 'bet_33'] as const;
    for (const street of ['flop', 'turn', 'river'] as const) {
      s.rewindToStreet(street);
      for (let i = 0; i < 60; i += 1) {
        s.submitHeroAction(kinds[i % kinds.length]!);
        s.stepVillainBot();
      }
    }
    const actions = s.actionsSignal.value;
    expect(actions.length).toBeLessThan(12);
    for (const a of actions) expect(a.label).not.toMatch(/ 0 bb$/);
    expect(s.heroRemainingStackBbSignal.value).toBeGreaterThanOrEqual(0);
    // The villain never answers a bet with a check.
    actions.forEach((a, i) => {
      if (a.label === 'Check' && a.actor === 'villain') expect(actions[i - 1]?.label.startsWith('Bet') && actions[i - 1]?.street === a.street).toBeFalsy();
    });
    const put = actions.reduce((sum, a) => sum + a.amountBb, 0);
    expect(s.currentPotBbSignal.value).toBeCloseTo(10.5 + put, 1);
  });

  it('ends the street when the last to act checks, and can start the spot over', () => {
    const s = createSandboxStore();
    s.loadPreset('pagum-top-pair-dry');
    expect(s.positionSignal.value).toBe('BTN');
    s.submitHeroAction('check');
    expect(s.bettingSignal.value).toMatchObject({ canCheckOrBet: false, canStepVillain: false, over: false });
    s.rewindToStreet('turn');
    expect(s.bettingSignal.value.canCheckOrBet).toBe(true);
    s.rewindToStart();
    expect(s.streetSignal.value).toBe('flop');
    expect(s.actionsSignal.value).toHaveLength(0);
  });

  it('opens a spot with a bet waiting: the hero answers it, and starting over brings it back', () => {
    const s = createSandboxStore();
    s.applyExternalSpot({ heroCards: ['Ah', 'Kh'], board: ['Qh', '7c', '2h'], potBb: 15, stackBb: 60, toCallBb: 5, position: 'BTN' });
    expect(s.currentPotBbSignal.value).toBe(15);
    expect(s.villainRemainingStackBbSignal.value).toBe(55);
    expect(s.bettingSignal.value).toMatchObject({ canCall: true, canCheckOrBet: false, toCallBb: 5 });
    s.submitHeroAction('call');
    expect(s.currentPotBbSignal.value).toBe(20);
    s.rewindToStart();
    expect(s.bettingSignal.value).toMatchObject({ canCall: true, toCallBb: 5 });
    s.loadPreset('pagum-top-pair-dry');
    s.rewindToStart();
    expect(s.actionsSignal.value).toEqual([]);
  });
});
