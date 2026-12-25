import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreetBaselineState } from '../../../domain/review/streetBaseline';
import { StreetBaselineSection } from './StreetBaselineSection';

const host = document.createElement('div');
afterEach(() => render(null, host));

describe('the badge on a street baseline', () => {
  // The turn is judged by the exact solver even though the flop before it was solved by the model.
  const state = {
    status: 'ready',
    street: 'turn',
    options: [{ label: 'check', kind: 'check', amountBb: null, freqPct: 100 }],
    playedIndex: 0,
    playedPct: 100,
    band: 'close',
    sizeMatch: null,
    potBb: 9.5,
    effectiveStackBb: 95.5,
    heroOutsideBaselineRange: false,
    assumedCallers: [],
    rareLine: false,
    heroLeftRangeOn: null,
    neuralStats: { uncharacterized: true },
  } as unknown as StreetBaselineState;

  it('names the exact solver on the turn', () => {
    render(<StreetBaselineSection street="turn" state={state} handClass="AKo" onRun={() => {}} onCancel={() => {}} />, host);
    expect(host.textContent).not.toContain('Neural flop solve');
    expect(host.textContent).toContain('Exact solve, assumed ranges');
  });

  it('offers one-click ghost-branch re-solve when rareLine is true on river', () => {
    const onResolve = vi.fn();
    const rareState = { ...state, street: 'river', rareLine: true } as unknown as StreetBaselineState;
    render(
      <StreetBaselineSection
        street="river"
        state={rareState}
        handClass="AKo"
        onRun={() => {}}
        onResolveGhostBranch={onResolve}
        onCancel={() => {}}
      />,
      host,
    );
    const btn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Re-solve this street with wider ranges'),
    );
    expect(btn).toBeTruthy();
    btn!.click();
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it('badges a ghost-branch re-solve honestly as re-solved from wider ranges', () => {
    const resolvedState = {
      ...state,
      street: 'river',
      rareLine: false,
      reSolvedFromAssumedRanges: true,
    } as unknown as StreetBaselineState;
    render(
      <StreetBaselineSection street="river" state={resolvedState} handClass="AKo" onRun={() => {}} onCancel={() => {}} />,
      host,
    );
    expect(host.textContent).toContain('Re-solved from wider ranges');
    expect(host.textContent).toContain('Prior street narrowing was skipped');
  });
});

describe('while a street is solving', () => {
  afterEach(() => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('shows the share done and the time left reported by the desktop solver', async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async () => ({ fraction: 0.4, secondsLeft: 7.6 }),
    };
    const state: StreetBaselineState = { status: 'loading', phase: 'flop' };
    render(<StreetBaselineSection street="turn" state={state} handClass="AKo" onRun={() => {}} onCancel={() => {}} />, host);
    await vi.waitFor(() =>
      expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40'),
    );
    expect(host.textContent).toContain('Solving the flop… about 8 s left');
  });
});
