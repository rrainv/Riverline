import { describe, expect, it } from 'vitest';
import ladderJson from './data/preflop-ladder-v2.json';
import { PREFLOP_HAND_CLASSES } from '../hand-class';
import {
  hasPreflopLadder,
  lookupPreflopLadder,
  preflopLadderDepthRange,
  preflopLadderWorstExploitabilityBb,
} from './preflop-ladder';
import { queryMultidimensionalPreflop } from './preflop-interpolator';

interface RawConfig { tableSize: number; format: string; stackBb: number; spots: Record<string, string> }
const configs = (ladderJson as unknown as { configs: RawConfig[]; classOrder: string[] }).configs;
const classOrder = (ladderJson as unknown as { classOrder: string[] }).classOrder;
const STEPS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function rawMix(tableSize: number, format: string, stack: number, kind: string, position: string, line: string[], cls: string) {
  const cfg = configs.find((c) => c.tableSize === tableSize && c.format === format && c.stackBb === stack)!;
  const packed = cfg.spots[`${kind}|${position}|${line.join('>')}`]!;
  let left = classOrder.indexOf(cls);
  for (let at = 0; at < packed.length; at += 3) {
    left -= STEPS.indexOf(packed[at]!) + 1;
    if (left >= 0) continue;
    const fold = STEPS.indexOf(packed[at + 1]!) / 63;
    const call = STEPS.indexOf(packed[at + 2]!) / 63;
    return { fold, call, raise: 1 - fold - call };
  }
  throw new Error(`no ${cls}`);
}

describe('preflop ladder', () => {
  it('has trees for the table sizes and formats the app asks for', () => {
    for (const size of [2, 3, 6, 8]) {
      for (const fmt of ['cash', 'cash_norake', 'tourney_bba'] as const) {
        expect(hasPreflopLadder(size, fmt), `${size} ${fmt}`).toBe(true);
      }
    }
    expect(preflopLadderDepthRange(6, 'cash_norake')).toEqual({ min: 10, max: 200 });
    expect(preflopLadderDepthRange(8, 'cash_norake')).toEqual({ min: 10, max: 100 });
  });

  it('every solved tree is nearly unexploitable', () => {
    expect(preflopLadderWorstExploitabilityBb()).toBeLessThan(0.01);
  });

  it('returns the stored numbers at a solved depth', () => {
    const hit = lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 100, kind: 'rfi', position: 'BTN', raisers: [] })!;
    expect(hit.derivation).toBe('solved');
    for (const cls of ['AA', 'AKo', '72o', 'T9s', 'A5s']) {
      const want = rawMix(6, 'cash_norake', 100, 'rfi', 'BTN', [], cls);
      const got = hit.frequencies[cls]!;
      expect(got.raise).toBeCloseTo(want.raise, 10);
      expect(got.fold).toBeCloseTo(want.fold, 10);
      expect(got.raise + got.call + got.fold).toBeCloseTo(1, 10);
    }
  });

  it('interpolates between solved depths in the log of the stack, and clamps outside the ladder', () => {
    const a = rawMix(6, 'cash_norake', 40, 'rfi', 'CO', [], 'K9s');
    const b = rawMix(6, 'cash_norake', 50, 'rfi', 'CO', [], 'K9s');
    const stack = 45;
    const t = (Math.log(stack) - Math.log(40)) / (Math.log(50) - Math.log(40));
    const mid = lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: stack, kind: 'rfi', position: 'CO', raisers: [] })!;
    expect(mid.derivation).toBe('interpolated');
    expect(mid.frequencies.K9s!.raise).toBeCloseTo(a.raise * (1 - t) + b.raise * t, 10);
    const deep = lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 400, kind: 'rfi', position: 'CO', raisers: [] })!;
    expect(deep.derivation).toBe('clamped');
    expect(deep.highStackBb).toBe(200);
    const shallow = lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 5, kind: 'rfi', position: 'CO', raisers: [] })!;
    expect(shallow.derivation).toBe('clamped');
  });

  it('says nothing when the ladder does not hold the spot', () => {
    expect(lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 100, kind: 'facing_open', position: 'UTG', raisers: ['UTG'] })).toBeNull();
    expect(lookupPreflopLadder({ tableSize: 7, format: 'cash_norake', stackBb: 100, kind: 'rfi', position: 'UTG', raisers: [] })).toBeNull();
  });
});

describe('solved preflop shape', () => {
  const pct = (m: Record<string, { raise: number; call: number; fold: number }>, f: (x: { raise: number; call: number; fold: number }) => number) => {
    let total = 0;
    let all = 0;
    for (const cls of PREFLOP_HAND_CLASSES) {
      const w = cls.length === 2 ? 6 : cls.endsWith('s') ? 4 : 12;
      total += w * f(m[cls]!);
      all += w;
    }
    return (100 * total) / all;
  };

  it('opens tighter from early seats than from the button', () => {
    const open = (position: string) =>
      pct(lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 100, kind: 'rfi', position, raisers: [] })!.frequencies, (x) => x.raise);
    expect(open('UTG')).toBeLessThan(open('HJ'));
    expect(open('HJ')).toBeLessThan(open('CO'));
    expect(open('CO')).toBeLessThan(open('BTN'));
  });

  it('3-bets a narrower set of hands than it defends', () => {
    const bb = lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 100, kind: 'facing_open', position: 'BB', raisers: ['BTN'] })!.frequencies;
    const threeBet = pct(bb, (x) => x.raise);
    const defend = pct(bb, (x) => x.raise + x.call);
    expect(threeBet).toBeGreaterThan(3);
    expect(threeBet).toBeLessThan(defend);
    expect(defend).toBeLessThan(90);
  });
});

describe('queryMultidimensionalPreflop with the ladder', () => {
  it('answers a solved spot from the ladder and says so', () => {
    const r = queryMultidimensionalPreflop({ tableSize: 6, stackDepthBb: 100, spotClass: 'preflop_rfi', position: 'BTN' });
    expect(r.derivation).toBe('solved');
    expect(r.qualifier).toContain('solved tree');
    expect(r.tier).toBe('estimated');
  });

  it('keeps heads-up short stacks on the exact push/fold table', () => {
    const r = queryMultidimensionalPreflop({ tableSize: 2, stackDepthBb: 10, spotClass: 'preflop_rfi', position: 'BTN' });
    expect(r.derivation).toBe('push_fold');
  });

  it('falls back to the formula anchors for limped pots and says it did not solve them', () => {
    const r = queryMultidimensionalPreflop({ tableSize: 6, stackDepthBb: 100, spotClass: 'preflop_facing_limp', position: 'BTN', limpersCount: 2 });
    expect(r.derivation).not.toBe('solved');
    expect(r.available).toBe(true);
  });

  it('uses a 3-bettor position to find a solved facing-3-bet spot', () => {
    const r = queryMultidimensionalPreflop({
      tableSize: 6,
      stackDepthBb: 100,
      spotClass: 'preflop_facing_3bet',
      position: 'BTN',
      raisers: ['BTN', 'BB'],
    });
    expect(r.derivation).toBe('solved');
  });
});

describe('pots with more than two players', () => {
  const ask = (kind: 'facing_open' | 'facing_3bet', position: string, raisers: string[], line: string[]) =>
    lookupPreflopLadder({ tableSize: 6, format: 'cash_norake', stackBb: 100, kind, position, raisers, line })!.frequencies;
  const share = (m: Record<string, { raise: number; call: number; fold: number }>, action: 'raise' | 'call' | 'fold') =>
    PREFLOP_HAND_CLASSES.reduce((sum, c) => sum + (c.length === 2 ? 6 : c.endsWith('s') ? 4 : 12) * m[c]![action], 0) / 1326;

  it('answers an open that somebody already called as its own question', () => {
    const alone = ask('facing_open', 'BB', ['CO'], ['CO']);
    const called = ask('facing_open', 'BB', ['CO'], ['CO', 'BTN*']);
    expect(called.AA!.raise).toBeGreaterThan(0.95);
    expect(called['72o']!.fold).toBeGreaterThan(0.95);
    expect(share(called, 'fold')).not.toBeCloseTo(share(alone, 'fold'), 2);
  });

  it('gives a player who never opened an answer to a 3-bet, and it is a tight one', () => {
    const cold = ask('facing_3bet', 'CO', ['UTG', 'HJ'], ['UTG', 'HJ']);
    expect(cold.AA!.fold).toBeLessThan(0.05);
    expect(cold.QJo!.fold).toBeGreaterThan(0.95);
    expect(share(cold, 'fold')).toBeGreaterThan(0.9);
  });

  it('lets the caller of an open answer a squeeze', () => {
    const caller = ask('facing_3bet', 'BTN', ['CO', 'BB'], ['CO', 'BTN*', 'BB']);
    expect(caller['72o']!.fold).toBeGreaterThan(0.9);
    expect(caller.AA!.fold).toBeLessThan(0.05);
  });
});

describe('short stacks', () => {
  it('answers a small open and an all-in open as different questions', () => {
    const ask = (lastRaiseAllIn: boolean) =>
      lookupPreflopLadder({
        tableSize: 8, format: 'cash_norake', stackBb: 20, kind: 'facing_open', position: 'BTN', raisers: ['UTG'], lastRaiseAllIn,
      })!;
    const sized = ask(false);
    const jam = ask(true);
    expect(sized.allIn).toBe(false);
    expect(jam.allIn).toBe(true);
    // Against an all-in there is nothing to raise; against a small open aces move in.
    expect(jam.frequencies.AA!.raise).toBe(0);
    expect(jam.frequencies.AA!.call).toBeGreaterThan(0.98);
    expect(sized.frequencies.AA!.raise).toBeGreaterThan(0.98);
  });
});
