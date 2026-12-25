import { describe, expect, it } from 'vitest';
import ladderJson from './data/preflop-ladder-v2.json';
import { PREFLOP_HAND_CLASSES } from '../hand-class';
import {
  hasPreflopLadder,
  lookupPreflopLadder,
  preflopLadderDepthRange,
  preflopLadderWorstExploitabilityBb,
} from './preflop-ladder';
import { positionsForTableSize, STRATEGY_TABLE_SIZES } from './context';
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
  it('holds exactly the table sizes the app offers, in every format', () => {
    expect([...new Set(configs.map((c) => c.tableSize))].sort((a, b) => a - b)).toEqual([...STRATEGY_TABLE_SIZES]);
    for (const size of STRATEGY_TABLE_SIZES) {
      for (const fmt of ['cash', 'cash_norake', 'tourney_bba'] as const) {
        expect(hasPreflopLadder(size, fmt), `${size} ${fmt}`).toBe(true);
      }
    }
    expect(preflopLadderDepthRange(6, 'cash_norake')).toEqual({ min: 10, max: 200 });
    expect(preflopLadderDepthRange(8, 'cash_norake')).toEqual({ min: 10, max: 100 });
  });

  it('names every seat as the app does', () => {
    for (const cfg of configs) {
      // Heads-up the tables call the button by its blind.
      const seats = cfg.tableSize === 2 ? ['SB', 'BB'] : positionsForTableSize(cfg.tableSize as 6);
      const named = new Set<string>();
      for (const name of Object.keys(cfg.spots)) {
        const [, position, line] = name.split('|');
        for (const p of [position!, ...line!.split('>').filter(Boolean)]) named.add(p.replace(/[!*]/g, ''));
      }
      expect([...named].sort(), `${cfg.tableSize} ${cfg.format} ${cfg.stackBb}`).toEqual([...seats].sort());
    }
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
    expect(lookupPreflopLadder({ tableSize: 10, format: 'cash_norake', stackBb: 100, kind: 'rfi', position: 'UTG', raisers: [] })).toBeNull();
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

  it('opens at least as wide with fewer players behind, and alike with the same number, at every table size', () => {
    for (const format of ['cash', 'cash_norake', 'tourney_bba'] as const) {
      for (const stackBb of [30, 40, 60, 100]) {
        /** Share opened by players behind, one entry per table size that has the seat. */
        const byBehind = new Map<number, number[]>();
        for (const tableSize of STRATEGY_TABLE_SIZES.filter((n) => n > 2)) {
          const seats = positionsForTableSize(tableSize);
          let previous = 0;
          // The small blind is left out: it opens to a bigger size, out of position.
          for (const [i, position] of seats.slice(0, -2).entries()) {
            const open = pct(lookupPreflopLadder({ tableSize, format, stackBb, kind: 'rfi', position, raisers: [] })!.frequencies, (x) => x.raise);
            expect(open, `${tableSize} ${format} ${stackBb} ${position}`).toBeGreaterThan(previous);
            previous = open;
            const behind = seats.length - 1 - i;
            byBehind.set(behind, [...(byBehind.get(behind) ?? []), open]);
          }
        }
        for (const [behind, opens] of byBehind) {
          expect(Math.max(...opens) - Math.min(...opens), `${format} ${stackBb}, ${behind} behind: ${opens.map((o) => o.toFixed(1)).join(' ')}`).toBeLessThan(3);
        }
      }
    }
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

describe('every table size answers what the app can ask', () => {
  it.each([...STRATEGY_TABLE_SIZES])('%i players', (tableSize) => {
    const seats = positionsForTableSize(tableSize);
    const missing: string[] = [];
    for (const stackDepthBb of [20, 45, 100]) {
      const ask = (spotClass: 'preflop_rfi' | 'preflop_facing_open' | 'preflop_facing_3bet' | 'preflop_facing_4bet', position: string, line: string[]) => {
        const raisers = line.filter((p) => !p.endsWith('*'));
        const r = queryMultidimensionalPreflop({ tableSize, stackDepthBb, spotClass, position, openerPosition: raisers[0] ?? null, raisers, line });
        const callersCounted = raisers.length === line.length || r.countsCallers === true;
        if (!r.available || r.source !== 'ladder' || !callersCounted) missing.push(`${stackDepthBb} ${position} ${line.join('>')}`);
      };
      seats.slice(0, -1).forEach((opener, o) => {
        ask('preflop_rfi', opener, []);
        seats.slice(o + 1).forEach((second, k) => {
          ask('preflop_facing_open', second, [opener]);
          ask('preflop_facing_3bet', opener, [opener, second]);
          ask('preflop_facing_4bet', second, [opener, second, opener]);
          for (const third of seats.slice(o + k + 2)) {
            ask('preflop_facing_open', third, [opener, `${second}*`]);
            ask('preflop_facing_3bet', third, [opener, second]);
            ask('preflop_facing_3bet', opener, [opener, `${second}*`, third]);
          }
        });
      });
    }
    expect(missing).toEqual([]);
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

/** Fold share of every hand class in one packed spot. */
function folds(packed: string): Record<string, number> {
  const out: Record<string, number> = {};
  let at = 0;
  for (let i = 0; i < packed.length; i += 3) {
    const run = STEPS.indexOf(packed[i]!) + 1;
    for (let k = 0; k < run; k++) out[classOrder[at++]!] = STEPS.indexOf(packed[i + 1]!) / 63;
  }
  return out;
}

describe('every spot of every table', () => {
  const faults = (check: (mix: Record<string, number>, kind: string) => string | null): string[] =>
    configs.flatMap((c) =>
      Object.entries(c.spots).flatMap(([key, packed]) => {
        const fault = check(folds(packed), key.split('|')[0]!);
        return fault ? [`${c.format} ${c.tableSize}-max ${c.stackBb}bb ${key}: ${fault}`] : [];
      }),
    );
  const none = (list: string[]) => expect(list.length, list.slice(0, 10).join('\n')).toBe(0);

  it('never folds aces', () => {
    none(faults((f) => (f.AA! > 0.05 ? `folds AA ${f.AA!.toFixed(2)}` : null)));
  });

  it('never folds kings first in or facing one raise', () => {
    none(faults((f, kind) => ((kind === 'rfi' || kind === 'facing_open') && f.KK! > 0.05 ? `folds KK ${f.KK!.toFixed(2)}` : null)));
  });

  it('never puts chips in with junk from a seat that has none in', () => {
    const TRASH = ['72o', '82o', '83o', '92o', '93o', '73o', '32o', '42o', '62o', 'T2o'];
    const bad = configs.flatMap((c) =>
      Object.entries(c.spots).flatMap(([key, packed]) => {
        const [kind, position, line] = key.split('|') as [string, string, string];
        const players = line.split('>').map((p) => p.replace(/[!*]$/, ''));
        // The big blind closing the action against one raise has a price for almost anything.
        if (kind === 'rfi' || players.includes(position) || (position === 'BB' && kind === 'facing_open')) return [];
        const f = folds(packed);
        const played = TRASH.reduce((sum, h) => sum + 1 - f[h]!, 0) / TRASH.length;
        return played > 0.1 ? [`${c.format} ${c.tableSize}-max ${c.stackBb}bb ${key}: ${played.toFixed(2)}`] : [];
      }),
    );
    none(bad);
  });

  it('opens a suited hand at least as often as the same hand offsuit', () => {
    none(
      faults((f, kind) => {
        if (kind !== 'rfi') return null;
        const off = Object.keys(f).find((h) => h.endsWith('o') && f[`${h.slice(0, 2)}s`]! - f[h]! > 0.2);
        return off ? `folds ${off.slice(0, 2)}s more than ${off}` : null;
      }),
    );
  });
});
