import { describe, expect, it } from 'vitest';
import type { SolvedNodeInspection } from '../../engine-api';
import { summarizeNodeRangeComposition } from './rangeEvolution';

describe('summarizeNodeRangeComposition', () => {
  it('groups combos by board-relative hand category and aggregates bet/check frequencies', () => {
    const inspection = {
      nodeId: 0,
      player: 0,
      potBb: 10,
      actions: [
        { actionIndex: 0, label: 'check', kind: 'check', amountBb: null, nextNodeId: 1, isTerminal: false, frequency: 0.5 },
        { actionIndex: 1, label: 'bet 75%', kind: 'bet', amountBb: 7.5, nextNodeId: 2, isTerminal: false, frequency: 0.5 },
      ],
      combosByHandClass: {
        KK: [{ comboId: 'KhKd', cards: ['Kh', 'Kd'], handClass: 'KK', weight: 1, actionFrequencies: { check: 0.1, 'bet 75%': 0.9 }, evBb: 8, evGapBb: 0, isCloseCall: false }],
        AKo: [{ comboId: 'AcKc', cards: ['Ac', 'Kc'], handClass: 'AKo', weight: 1, actionFrequencies: { check: 0.4, 'bet 75%': 0.6 }, evBb: 5, evGapBb: 0, isCloseCall: false }],
        '65s': [{ comboId: '6h5h', cards: ['6h', '5h'], handClass: '65s', weight: 2, actionFrequencies: { check: 0.75, 'bet 75%': 0.25 }, evBb: 1, evGapBb: 0, isCloseCall: false }],
      },
      matrix169: [],
    } as unknown as SolvedNodeInspection;

    const buckets = summarizeNodeRangeComposition(inspection, ['Ks', '9d', '4c', '2h', '7s']);
    const byId = new Map(buckets.map((b) => [b.id, b]));

    expect(byId.get('sets_plus')?.sharePct).toBeCloseTo(25, 1);
    expect(byId.get('sets_plus')?.betRaisePct).toBe(90);
    expect(byId.get('top_overpair')?.sharePct).toBeCloseTo(25, 1);
    expect(byId.get('top_overpair')?.betRaisePct).toBe(60);
    expect(byId.get('air')?.sharePct).toBeCloseTo(50, 1);
    expect(byId.get('air')?.betRaisePct).toBe(25);
  });
});
