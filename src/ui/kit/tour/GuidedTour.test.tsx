import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAppearance } from '../../../domain/appearance';
import { activeRouteSignal } from '../../../domain/shellState';
import { WELCOME_TOUR } from '../../tours/welcomeTour';
import { GuidedTour, type TourDefinition } from './GuidedTour';

function buttonByText(text: string): HTMLButtonElement {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text);
  if (!btn) throw new Error(`no button "${text}"`);
  return btn as HTMLButtonElement;
}

describe('GuidedTour', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    initAppearance();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('opens with the Lamp introducing itself and walks beat by beat into other rooms', () => {
    act(() => {
      render(<GuidedTour tour={WELCOME_TOUR} event={null} onClose={() => undefined} />, host);
    });
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()?.textContent).toContain('Hello, I am the Lamp');

    act(() => buttonByText('Next').click());
    expect(dialog()?.textContent).toContain('How I talk about numbers');

    // Jump to the Solver chapter through its chapter button.
    const solverChapter = document.querySelector('button[aria-label="Solver"]') as HTMLButtonElement;
    act(() => solverChapter.click());
    const current = document.querySelector('button[aria-current="step"]');
    expect(current?.getAttribute('aria-label')).toBe('Solver');
    expect(activeRouteSignal.value).toBe('strategy');
    expect(dialog()?.textContent).toContain('1 / 5');
  });

  it('colours card text in the Lamp line and closes on Escape', () => {
    const onClose = vi.fn();
    act(() => {
      render(<GuidedTour tour={WELCOME_TOUR} event={null} onClose={onClose} />, host);
    });
    act(() => (document.querySelector('button[aria-label="Getting around"]') as HTMLButtonElement).click());
    const hearts = Array.from(document.querySelectorAll('[role="dialog"] bdi')).filter(
      (s) => s.textContent === 'Q♥',
    );
    expect(hearts.length).toBe(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('finishes with Start studying on the last beat', () => {
    const onClose = vi.fn();
    act(() => {
      render(<GuidedTour tour={WELCOME_TOUR} event={null} onClose={onClose} />, host);
    });
    act(() => (document.querySelector('button[aria-label="Ready"]') as HTMLButtonElement).click());
    act(() => buttonByText('Start studying').click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('waits on a do-step until the room reports that action, then moves on', () => {
    const entered = vi.fn();
    const tour: TourDefinition = {
      id: 'test',
      steps: [
        { section: () => 'Test', targets: [], mood: 'curious', title: () => 'Do it', say: () => 'Click deal.', tryIt: () => 'Click Deal.', waitFor: 'table.acted', enter: entered },
        { section: () => 'Test', targets: [], mood: 'speaking', title: () => 'After', say: () => 'Done.' },
      ],
    };
    const onClose = vi.fn();
    const view = (event: { name: string; seq: number } | null) =>
      act(() => {
        render(<GuidedTour tour={tour} event={event} onClose={onClose} />, host);
      });
    view({ name: 'table.acted', seq: 4 });
    const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(entered).toHaveBeenCalledTimes(1);
    expect(dialog()).toContain('Do it');
    // An event from before the step opened, or another action, does not count.
    view({ name: 'table.next', seq: 5 });
    expect(dialog()).toContain('Do it');
    view({ name: 'table.acted', seq: 6 });
    expect(dialog()).toContain('After');
    act(() => buttonByText('Done').click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lets the user skip a do-step without doing it', () => {
    const tour: TourDefinition = {
      id: 'test',
      steps: [
        { section: () => 'Test', targets: [], mood: 'curious', title: () => 'Do it', say: () => 'Click deal.', waitFor: 'table.acted' },
        { section: () => 'Test', targets: [], mood: 'speaking', title: () => 'After', say: () => 'Done.' },
      ],
    };
    act(() => {
      render(<GuidedTour tour={tour} event={null} onClose={() => undefined} />, host);
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Do it');
    act(() => buttonByText('Skip this step').click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('After');
  });
});
