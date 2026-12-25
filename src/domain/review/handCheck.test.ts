import { describe, expect, it } from 'vitest';
import { createEngineClient } from '../../engine-api';
import { createHandCheck } from './handCheck';
import { buildStarterFridayHandRecord } from './reviewStore';
import type { StreetBaselineState } from './streetBaseline';

const engine = createEngineClient({ mode: 'inline' });
const hand = (id: string) => ({ ...buildStarterFridayHandRecord(engine), objectId: id });
const now = () => Promise.resolve();

function ready(cost: number, playedPct = 5): StreetBaselineState {
  return {
    status: 'ready',
    street: 'flop',
    options: [],
    playedIndex: 0,
    playedPct,
    evGapBb: cost,
    band: 'far',
    sizeMatch: null,
    potBb: 10,
    effectiveStackBb: 50,
    heroOutsideBaselineRange: false,
    assumedCallers: [],
    rareLine: false,
    heroLeftRangeOn: null,
  };
}

describe('hand check', () => {
  it('puts the decision that gave up most on top and leaves out differences that cost nothing', async () => {
    const costs = new Map([['cheap', 0.02], ['dear', 3], ['middling', 0.8]]);
    const order = ['cheap', 'dear', 'middling'];
    const hands = order.map((id) => ({ ...hand(id), payload: { ...hand(id).payload, handId: id } }));
    const check = createHandCheck({
      engine,
      wait: now,
      solverBusy: () => false,
      judgeStreet: async (input) => ready(costs.get(input.payload.handId)!),
    });
    await check.start(hands);
    const s = check.state.value;
    expect(s).toMatchObject({ status: 'done', total: 3, done: 3 });
    const costed = s.findings.filter((f) => f.costBb !== null).map((f) => f.objectId);
    expect(costed).toEqual(['dear', 'middling']);
  });

  it('counts what it could not check instead of calling it fine', async () => {
    const check = createHandCheck({
      engine,
      wait: now,
      solverBusy: () => false,
      judgeStreet: async () => ({ status: 'unavailable', reason: 'multiway' }),
    });
    await check.start([hand('a')]);
    expect(check.state.value.uncheckedDecisions).toBeGreaterThan(0);
    expect(check.state.value.findings.every((f) => f.street === 'preflop')).toBe(true);
  });

  it('tries again when another screen cancels its solve, and stops when told to', async () => {
    let calls = 0;
    const retried = createHandCheck({
      engine,
      wait: now,
      solverBusy: () => false,
      judgeStreet: async () => ((calls += 1) === 1 ? { status: 'idle' } : ready(2)),
    });
    await retried.start([hand('a')]);
    expect(calls).toBeGreaterThan(1);
    expect(retried.state.value.findings[0]?.costBb).toBe(2);

    const stopping = createHandCheck({
      engine,
      wait: now,
      solverBusy: () => false,
      judgeStreet: async () => {
        stopping.stop();
        return ready(2);
      },
    });
    await stopping.start([hand('a'), hand('b')]);
    expect(stopping.state.value).toMatchObject({ status: 'stopped', done: 0, findings: [] });
  });
});
