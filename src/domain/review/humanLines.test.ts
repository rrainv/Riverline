import { describe, expect, it } from 'vitest';
import {
  buildRiverTree,
  createRiverSolverSession,
  holdemComboIdForCards,
  inspectRiverNode,
  lookupPreflopLadder,
  queryMultidimensionalPreflop,
  rangeWeight,
  type RiverBetMenu,
} from '../../../engine';
import {
  buildPreflopRangesAtFlop,
  runMultiway,
  OPPONENT_PRESETS,
} from '../../engine-api';
import { isRareLine, type StreetSolve } from '../../engine-api/street-baseline';

/**
 * Zero-blunder suite for messy, realistic human lines (cold calls, limps, huge overbets,
 * short stacks, multiway). Global exploitability is reach-weighted and hides errors on
 * unusual lines; these tests fail on any obvious blunder regardless of global exploitability.
 */
describe('human-line zero-blunder suite', () => {
  it('cold-calling an open from CO/BTN gives a real non-junk range and keeps hero-blocking combos', () => {
    const actions = [
      { positionLabel: 'UTG', type: 'fold' as const },
      { positionLabel: 'HJ', type: 'raise' as const, amountToMilliBb: 2500 },
      { positionLabel: 'CO', type: 'call' as const },
      { positionLabel: 'BTN', type: 'fold' as const },
      { positionLabel: 'SB', type: 'fold' as const },
      { positionLabel: 'BB', type: 'fold' as const },
    ];
    const r = buildPreflopRangesAtFlop({
      actions,
      seatCount: 6,
      stackBb: 100,
      heroPositionLabel: 'HJ',
      heroCards: ['As', 'Kd'],
      board: ['Qh', '7c', '2d'],
      format: 'cash',
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(rangeWeight(r.ipRange)).toBeGreaterThan(30);
    // Trash never enters a cold-calling range.
    expect(r.ipRange[holdemComboIdForCards(['7s', '2c'])] ?? 0).toBe(0);
    // Bug 115 guard: hero's cards are not stripped from villain's range before solving.
    expect(r.ipRange[holdemComboIdForCards(['As', 'Qs'])] ?? 0).toBeGreaterThan(0);
  });

  it('short-stack (15-20 bb) facing a jam vs a sized open never folds AA', () => {
    const sized = lookupPreflopLadder({
      tableSize: 8,
      format: 'cash_norake',
      stackBb: 20,
      kind: 'facing_open',
      position: 'BTN',
      raisers: ['UTG'],
      lastRaiseAllIn: false,
    })!;
    const jam = lookupPreflopLadder({
      tableSize: 8,
      format: 'cash_norake',
      stackBb: 20,
      kind: 'facing_open',
      position: 'BTN',
      raisers: ['UTG'],
      lastRaiseAllIn: true,
    })!;
    expect(sized.frequencies.AA!.fold).toBeLessThan(0.01);
    expect(jam.frequencies.AA!.fold).toBeLessThan(0.01);
    expect(jam.frequencies.AA!.call).toBeGreaterThan(0.98);
  });

  it('limped pots always return an available preflop baseline (no dead end)', () => {
    const r = queryMultidimensionalPreflop({
      tableSize: 6,
      stackDepthBb: 100,
      spotClass: 'preflop_facing_limp',
      position: 'BTN',
      limpersCount: 2,
    });
    expect(r.available).toBe(true);
    expect(r.frequencies.AA!.raise).toBeGreaterThan(0.8);
    expect(r.frequencies['72o']!.fold).toBeGreaterThan(0.8);
  });

  it('river solver facing a 6x pot overbet shove never folds the nuts and never calls with air that beats nothing', () => {
    // Board: Ks 8d 4c 2h 9s.
    // OOP has KQ (strong value, bets/shoves) and 65s (air bluff); IP has KK (nuts) and 32o (beats nothing).
    const menu: RiverBetMenu = { betPcts: [], raisePcts: [], raiseCap: 0, includeAllIn: true };
    const kq = holdemComboIdForCards(['Kh', 'Qd']);
    const bluff = holdemComboIdForCards(['6c', '5c']);
    const nuts = holdemComboIdForCards(['Kd', 'Kc']);
    const air = holdemComboIdForCards(['3c', '2c']);
    const session = createRiverSolverSession(
      {
        spotId: 'human-overbet-6x',
        board: ['Ks', '8d', '4c', '2h', '9s'],
        potBb: 10,
        effectiveStackBb: 60, // 6x pot shove
        oopRangeByCombo: { [kq]: 1, [bluff]: 1 },
        ipRangeByCombo: { [nuts]: 1, [air]: 1 },
        betMenu: menu,
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 300 },
    );
    session.stepIterations(300);
    const internal = session.getInternalState();
    const root = inspectRiverNode(internal, 0)!;
    const shoveIdx = root.actions.findIndex((a) => a.kind === 'all_in');
    expect(shoveIdx).toBeGreaterThanOrEqual(0);
    const facingShove = inspectRiverNode(internal, root.actions[shoveIdx]!.nextNodeId)!;
    const foldAct = facingShove.actions.find((a) => a.kind === 'fold')!;
    const callAct = facingShove.actions.find((a) => a.kind === 'call')!;
    const allCombos = Object.values(facingShove.combosByHandClass).flat();
    const nutsFreqs = allCombos.find((c) => c.comboId === nuts)!.actionFrequencies;
    const airFreqs = allCombos.find((c) => c.comboId === air)!.actionFrequencies;
    expect(nutsFreqs[foldAct.label]!).toBeLessThan(0.01);
    expect(nutsFreqs[callAct.label]!).toBeGreaterThan(0.99);
    expect(airFreqs[callAct.label]!).toBeLessThan(0.01);
  });

  it('flags card-blocked ghost lines as rare so Review never shows noise on <2% non-blocking reach', async () => {
    const tree = buildRiverTree(13.5, 93.5, { betPcts: [], raisePcts: [], raiseCap: 0, includeAllIn: true });
    const rootNode = tree[0]!;
    if (rootNode.terminal) throw new Error('expected decision root');
    const asShove = holdemComboIdForCards(['As', '4s']);
    const nonAsShove = holdemComboIdForCards(['9h', '9c']);
    const heroAs = holdemComboIdForCards(['As', '9c']);
    const shoveIdx = rootNode.actions.findIndex((a) => a.kind === 'all_in');
    const solve: StreetSolve = {
      street: 'river',
      tree,
      strategyAt: async (id) =>
        id === 0
          ? {
              byCombo: new Map<string, readonly number[]>([
                [asShove, rootNode.actions.map((_, i) => (i === shoveIdx ? 1 : 0))],
                [nonAsShove, rootNode.actions.map((_, i) => (i === shoveIdx ? 0.001 : 0.999))],
              ]),
            }
          : null,
    };
    const rare = await isRareLine(
      solve,
      [{ type: 'all_in', amountToBb: 93.5, actorIsOop: true }],
      { oopRange: { [asShove]: 1, [nonAsShove]: 1 }, ipRange: { [heroAs]: 1 } },
      { cards: ['As', '9c'], isOop: false },
    );
    expect(rare).toBe(true);
  });

  it('multiway 3-player and 4-player postflop spots always return valid options (no dead end)', async () => {
    const res = await runMultiway({
      kind: 'postflop',
      input: {
        heroCards: ['As', 'Ks'],
        board: ['Kh', '8d', '4c'],
        potBb: 12,
        heroStackBb: 88,
        facing: { kind: 'none' },
        opponents: [
          { id: 'v1', profile: OPPONENT_PRESETS.station, preflopLine: 'limped', stackBb: 88 },
          { id: 'v2', profile: OPPONENT_PRESETS.regular, preflopLine: 'called_raise', stackBb: 88 },
          { id: 'v3', profile: OPPONENT_PRESETS.nit, preflopLine: 'called_raise', stackBb: 88 },
        ],
      },
    });
    expect(res.kind).toBe('postflop');
    expect(res.result.options.length).toBeGreaterThanOrEqual(2);
    expect(res.result.options.every((o) => Number.isFinite(o.evBb))).toBe(true);
  });
});
