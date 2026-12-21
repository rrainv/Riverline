import { describe, expect, it } from 'vitest';
import { GOLDEN_V2_BET_MENU } from './abstractions';
import { buildStreetBaselineVerdict, walkObservedActions } from './baseline-path';
import { buildRiverTree } from './river-subgame';

const tree = buildRiverTree(12, 42, GOLDEN_V2_BET_MENU);

describe('golden_v2 tree', () => {
  it('has the node counts of the Rust trees the ship gate ran on', () => {
    // Measured with bench_flop_ort (golden_v2): pot 12 / stack 42 gave 57 nodes, pot 18 / stack 18 gave 33.
    expect(buildRiverTree(12, 42, GOLDEN_V2_BET_MENU)).toHaveLength(57);
    expect(buildRiverTree(18, 18, GOLDEN_V2_BET_MENU)).toHaveLength(33);
  });
});

describe('walkObservedActions', () => {
  it('follows check, then a bet that is in the tree', () => {
    const r = walkObservedActions(tree, [
      { type: 'check', actorIsOop: true },
      { type: 'bet', amountToBb: 4, actorIsOop: false },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.steps.map((s) => s.label)).toEqual(['Check', 'Bet 33%']);
    expect(r.steps[1]!.sizeMatch).toBeNull();
  });

  it('maps an odd size to the nearest tree size and says so', () => {
    const r = walkObservedActions(tree, [{ type: 'bet', amountToBb: 7, actorIsOop: true }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.steps[0]!.label).toBe('Bet 75%');
    expect(r.steps[0]!.sizeMatch).toEqual({ observedBb: 7, treeBb: 9 });
  });

  it('reads a jam as the all-in action', () => {
    const r = walkObservedActions(tree, [{ type: 'all_in', amountToBb: 42, actorIsOop: true }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.steps[0]!.label).toBe('All-in 42');
  });

  it('refuses when the wrong player acts or the tree has ended', () => {
    expect(walkObservedActions(tree, [{ type: 'check', actorIsOop: false }])).toMatchObject({
      ok: false,
      reason: 'wrong_actor',
    });
    expect(
      walkObservedActions(tree, [
        { type: 'check', actorIsOop: true },
        { type: 'check', actorIsOop: false },
        { type: 'check', actorIsOop: true },
      ]),
    ).toMatchObject({ ok: false, reason: 'tree_ended' });
  });
});

describe('buildStreetBaselineVerdict', () => {
  it('reads one combo from the flat action-by-combo strategy and bands the played action', () => {
    const root = tree[0]!;
    if (root.terminal) throw new Error('root is terminal');
    const na = root.actions.length;
    const comboCount = 3;
    const strategy = new Array<number>(na * comboCount).fill(0);
    // combo 1: check 70%, bet 33% 25%, all-in 5%
    strategy[0 * comboCount + 1] = 0.7;
    strategy[1 * comboCount + 1] = 0.25;
    strategy[4 * comboCount + 1] = 0.05;
    const check = buildStreetBaselineVerdict({ node: root, strategy, comboCount, comboIndex: 1, playedActionIndex: 0, sizeMatch: null });
    expect(check?.playedPct).toBe(70);
    expect(check?.band).toBe('close');
    const jam = buildStreetBaselineVerdict({ node: root, strategy, comboCount, comboIndex: 1, playedActionIndex: 4, sizeMatch: null });
    expect(jam?.band).toBe('far');
    expect(buildStreetBaselineVerdict({ node: root, strategy: [0.5], comboCount, comboIndex: 1, playedActionIndex: 0, sizeMatch: null })).toBeNull();
  });
});
