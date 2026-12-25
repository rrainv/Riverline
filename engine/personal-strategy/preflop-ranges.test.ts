import { describe, expect, it } from 'vitest';
import { HOLDEM_COMBOS, holdemComboIdForCards } from '../holdem-combos';
import { rangeWeight } from '../range-tracker';
import { queryMultidimensionalPreflop } from './preflop-interpolator';
import {
  buildPreflopRangesAtFlop,
  HERO_OUTSIDE_RANGE_WEIGHT,
  preflopRangeByClass,
  type PreflopRangesInput,
} from './preflop-ranges';
import type { PreflopVerdictAction } from './preflop-verdict';

const f = (positionLabel: string): PreflopVerdictAction => ({ positionLabel, type: 'fold' });
const raise = (positionLabel: string, bb: number): PreflopVerdictAction => ({
  positionLabel,
  type: 'raise',
  amountToMilliBb: bb * 1000,
});
const call = (positionLabel: string): PreflopVerdictAction => ({ positionLabel, type: 'call' });

const BTN_OPEN_BB_CALL = [f('UTG'), f('HJ'), f('CO'), raise('BTN', 2.5), f('SB'), call('BB')];

function input(overrides: Partial<PreflopRangesInput> = {}): PreflopRangesInput {
  return {
    actions: BTN_OPEN_BB_CALL,
    seatCount: 6,
    stackBb: 100,
    heroPositionLabel: 'BB',
    heroCards: ['Jh', 'Td'],
    board: ['Kh', '9s', '4d'],
    ...overrides,
  };
}

describe('buildPreflopRangesAtFlop', () => {
  it('puts the big blind out of position against a button open', () => {
    const r = buildPreflopRangesAtFlop(input());
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.heroIsOop).toBe(true);
    expect(r.oopPosition).toBe('BB');
    expect(r.ipPosition).toBe('BTN');
    expect(r.tier).toBe('estimated');
  });

  it("weights the opener's range by the baseline open frequency, minus dead cards", () => {
    const r = buildPreflopRangesAtFlop(input());
    if (r.status !== 'ready') throw new Error('not ready');
    const rfi = queryMultidimensionalPreflop({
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
    const dead = new Set(['Kh', '9s', '4d']);
    let expected = 0;
    for (const combo of HOLDEM_COMBOS) {
      if (dead.has(combo.cards[0]) || dead.has(combo.cards[1])) continue;
      expected += rfi.frequencies[combo.handClass]?.raise ?? 0;
    }
    expect(rangeWeight(r.ipRange)).toBeCloseTo(expected, 8);
  });

  it('removes only board cards from the opponent range, keeping hero-blocking combos for the solver (bug 115)', () => {
    const r = buildPreflopRangesAtFlop(input());
    if (r.status !== 'ready') throw new Error('not ready');
    const board = ['Kh', '9s', '4d'];
    let hasHeroCardCombo = false;
    for (const id of Object.keys(r.ipRange)) {
      const combo = HOLDEM_COMBOS.find((c) => c.id === id)!;
      expect(board.includes(combo.cards[0])).toBe(false);
      expect(board.includes(combo.cards[1])).toBe(false);
      if (combo.cards.includes('Jh') || combo.cards.includes('Td')) hasHeroCardCombo = true;
    }
    expect(hasHeroCardCombo).toBe(true);
  });

  it('adds hero hand at a small weight when the baseline never plays it', () => {
    const r = buildPreflopRangesAtFlop(input({ heroCards: ['7c', '2d'] }));
    if (r.status !== 'ready') throw new Error('not ready');
    expect(r.heroOutsideBaselineRange).toBe(true);
    expect(r.oopRange[holdemComboIdForCards(['7c', '2d'])]).toBe(HERO_OUTSIDE_RANGE_WEIGHT);
  });

  it('gives the same weights under a suit permutation (hearts and diamonds swapped)', () => {
    const swap = (card: string) =>
      card.endsWith('h') ? `${card[0]}d` : card.endsWith('d') ? `${card[0]}h` : card;
    const a = buildPreflopRangesAtFlop(input());
    const b = buildPreflopRangesAtFlop(
      input({
        heroCards: ['Jh', 'Td'].map(swap) as unknown as readonly [string, string],
        board: ['Kh', '9s', '4d'].map(swap),
      }),
    );
    if (a.status !== 'ready' || b.status !== 'ready') throw new Error('not ready');
    expect(Object.keys(b.ipRange).length).toBe(Object.keys(a.ipRange).length);
    for (const combo of HOLDEM_COMBOS) {
      const mapped = holdemComboIdForCards([swap(combo.cards[0]), swap(combo.cards[1])]);
      expect(b.ipRange[mapped] ?? 0).toBeCloseTo(a.ipRange[combo.id] ?? 0, 12);
      expect(b.oopRange[mapped] ?? 0).toBeCloseTo(a.oopRange[combo.id] ?? 0, 12);
    }
  });

  it('declines multiway pots instead of guessing', () => {
    const r = buildPreflopRangesAtFlop(
      input({ actions: [f('UTG'), f('HJ'), call('CO'), raise('BTN', 2.5), f('SB'), call('BB'), call('CO')] }),
    );
    expect(r).toEqual({ status: 'unsupported', reason: 'multiway' });
  });
});

describe('callers the tables almost never have', () => {
  const SEATS = ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const combos = (c: string) => (c.length === 2 ? 6 : c.endsWith('s') ? 4 : 12);
  const callOfOpen = (opener: string, caller: string) =>
    SEATS.map((p) => (p === opener ? raise(p, 2.5) : p === caller ? call(p) : f(p)));

  it('gives everyone who calls an open a range worth playing against, without junk', () => {
    const thin: string[] = [];
    for (const stackBb of [15, 20, 50, 100]) for (const format of ['cash', 'cash_norake', 'tourney_bba'] as const) {
      for (let o = 0; o < SEATS.length - 1; o += 1) for (let c = o + 1; c < SEATS.length; c += 1) {
        const range = preflopRangeByClass({ actions: callOfOpen(SEATS[o]!, SEATS[c]!), seatCount: 8, stackBb, format, positionLabel: SEATS[c]! })!;
        const held = Object.entries(range).reduce((sum, [h, w]) => sum + combos(h) * w, 0);
        const name = `${SEATS[o]} called by ${SEATS[c]}, ${stackBb} bb ${format}`;
        if (held < 30) thin.push(`${name}: ${held.toFixed(1)} combos`);
        if (SEATS[c] !== 'BB' && (range['72o']! > 0.02 || range['32o']! > 0.02)) thin.push(`${name}: junk`);
      }
    }
    expect(thin).toEqual([]);
  });

  it('says so, and leaves a call the tables do make alone', () => {
    const rare = buildPreflopRangesAtFlop(input({ seatCount: 8, stackBb: 50, format: 'cash', actions: callOfOpen('CO', 'BTN'), heroPositionLabel: 'CO' }));
    expect(rare).toMatchObject({ status: 'ready', assumedCallers: ['BTN'] });
    expect(buildPreflopRangesAtFlop(input())).toMatchObject({ status: 'ready', assumedCallers: [] });
  });
});
