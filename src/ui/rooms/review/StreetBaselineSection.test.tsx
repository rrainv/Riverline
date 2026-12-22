import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAppearance } from '../../../domain/appearance';
import type { StreetBaselineState } from '../../../domain/review/streetBaseline';
import { createReviewStore } from '../../../domain/review';
import { navigateTo } from '../../../domain/shellState';
import { createMemoryStudyBackend, createStudyRepository } from '../../../domain/storage';
import { createEngineClient } from '../../../engine-api';
import { StreetBaselineSection } from './StreetBaselineSection';
import { ReviewRoom } from './ReviewRoom';

async function waitUntil(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) break;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
}

const ready: StreetBaselineState = {
  status: 'ready',
  street: 'flop',
  options: [
    { label: 'Check', kind: 'check', amountBb: null, freqPct: 60 },
    { label: 'Bet 33%', kind: 'bet', amountBb: 4, freqPct: 35 },
    { label: 'All-in 42', kind: 'all_in', amountBb: 42, freqPct: 5 },
  ],
  playedIndex: 2,
  playedPct: 5,
  band: 'far',
  sizeMatch: { observedBb: 40, treeBb: 42 },
  potBb: 12,
  effectiveStackBb: 42,
  heroOutsideBaselineRange: true,
  heroLeftRangeOn: null,
  neuralStats: {
    elapsedMs: 40000,
    modelName: 'm.onnx',
    trust: 'estimated',
    oracleCalls: 100,
    outOfBoxRefreshes: 18,
    oodRowsOverThreshold: 0,
    oracleRows: 4900,
  },
};

describe('StreetBaselineSection', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    initAppearance();
    navigateTo('review', { pushHistory: false });
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('offers a user-started check and says how long it takes', () => {
    const onRun = vi.fn();
    render(<StreetBaselineSection street="flop" state={{ status: 'idle' }} handClass="AKs" onRun={onRun} onCancel={() => {}} />, host);
    expect(host.textContent).toContain('Heads-up pots only');
    const btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Check against the baseline'));
    btn!.click();
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('shows the mix, the verdict, the size mapping, the range note and the coverage share', () => {
    render(<StreetBaselineSection street="flop" state={ready} handClass="AKs" onRun={() => {}} onCancel={() => {}} />, host);
    const text = host.textContent ?? '';
    expect(text).toContain('Estimated');
    expect(text).toContain('Neural flop solve');
    expect(text).toContain('AKs · pot 12 bb · stack 42 bb');
    expect(text).toContain('You played All-in 42 bb.');
    expect(text).toContain('almost never plays it here (5%)');
    expect(text).toContain('You played 40 bb. The closest size in the baseline is 42 bb.');
    expect(text).toContain('outside the baseline range');
    expect(text).toContain('About 18% of the end-of-flop positions');
    expect(text).not.toMatch(/mistake|GTO/i);
  });

  it('says which street is being solved and lets the user cancel', () => {
    const onCancel = vi.fn();
    render(
      <StreetBaselineSection street="turn" state={{ status: 'loading', phase: 'flop' }} handClass="AKs" onRun={() => {}} onCancel={onCancel} />,
      host,
    );
    expect(host.textContent).toContain('Solving the flop…');
    expect(host.textContent).toContain('0 s');
    const btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Cancel');
    btn!.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('explains an unavailable baseline and offers to retry', () => {
    render(<StreetBaselineSection street="flop" state={{ status: 'unavailable', reason: 'multiway' }} handClass="AKs" onRun={() => {}} onCancel={() => {}} />, host);
    expect(host.textContent).toContain('heads-up pots only');
    render(null, host);
    render(
      <StreetBaselineSection street="flop" state={{ status: 'unavailable', reason: 'solve_failed', detail: 'boom' }} handClass="AKs" onRun={() => {}} onCancel={() => {}} />,
      host,
    );
    expect(host.textContent).toContain('The solve failed: boom');
  });

  it('in the browser build, Review says the flop baseline needs the desktop app', async () => {
    const store = createReviewStore({
      engine: createEngineClient({ mode: 'inline' }),
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
    render(<ReviewRoom store={store} />, host);
    await waitUntil(() => !store.decisionEvaluationSignal.value.isLoading);
    const flopDecision = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Decision 3'));
    expect(flopDecision).toBeTruthy();
    flopDecision!.click();
    await waitUntil(() => host.textContent?.includes('Check against the baseline') ?? false);
    const run = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Check against the baseline'));
    expect(run).toBeTruthy();
    run!.click();
    await waitUntil(() => host.textContent?.includes('runs in the desktop app') ?? false);
    expect(host.textContent).toContain('The flop baseline runs in the desktop app.');
  });
});
