import { describe, expect, it } from 'vitest';
import { computeTurnRunoutHeatmap } from './runout-strategy';

describe('computeTurnRunoutHeatmap', () => {
  it('scores flush-completing river cards as strongly favorable for OOP flush draw vs IP set', () => {
    const report = computeTurnRunoutHeatmap({
      turnBoard: ['Ks', '9s', '4d', '2c'],
      potBb: 20,
      oopRange: { AsQs: 1 },
      ipRange: { '9h9c': 1 },
    });

    expect(report.source).toBe('showdown_equity');
    expect(Object.keys(report.entriesByCard).length).toBe(48);
    expect(report.entriesByCard['Ks']).toBeUndefined();

    // A spade that does not pair the board (e.g., 7s) gives AsQs 100% equity vs 9h9c (20 bb vs ~4 bb mean).
    const spade = report.entriesByCard['7s'];
    expect(spade).toBeDefined();
    expect(spade!.oopEvBb).toBeCloseTo(20, 1);
    expect(spade!.oopDeltaBb).toBeGreaterThan(10);
    expect(spade!.tone).toBe('okHigh');

    // A brick (e.g., 3h) leaves AsQs with 0% equity vs 9h9c.
    const brick = report.entriesByCard['3h'];
    expect(brick).toBeDefined();
    expect(brick!.oopEvBb).toBeCloseTo(0, 1);
    expect(brick!.oopDeltaBb).toBeLessThan(-2);
    expect(brick!.tone).toBe('overHigh');

    // Top 3 OOP runouts should all be spades.
    expect(report.bestForOop.length).toBe(3);
    for (const e of report.bestForOop) {
      expect(e.card.endsWith('s')).toBe(true);
    }
  });

  it('uses exact equilibrium runouts when supplied by the turn solver', () => {
    const report = computeTurnRunoutHeatmap({
      turnBoard: ['Ks', '9s', '4d', '2c'],
      potBb: 10,
      oopRange: { AsQs: 1 },
      ipRange: { '9h9c': 1 },
      solverRunouts: [
        { riverCard: '7s', weight: 1, oopEvBb: 8.5, ipEvBb: 1.5, oopDeltaBb: 3.5 },
        { riverCard: '3h', weight: 1, oopEvBb: 1.5, ipEvBb: 8.5, oopDeltaBb: -3.5 },
        { riverCard: 'Qh', weight: 1, oopEvBb: 5.0, ipEvBb: 5.0, oopDeltaBb: 0 },
      ],
    });

    expect(report.source).toBe('equilibrium');
    expect(report.baselineOopEvBb).toBeCloseTo(5.0, 2);
    expect(report.entriesByCard['7s']!.tone).toBe('okHigh');
    expect(report.entriesByCard['3h']!.tone).toBe('overHigh');
    expect(report.entriesByCard['Qh']!.tone).toBe('neutral');
    expect(report.bestForOop[0]!.card).toBe('7s');
    expect(report.bestForIp[0]!.card).toBe('3h');
  });
});
