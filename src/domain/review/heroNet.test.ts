import { describe, expect, it } from 'vitest';
import { createEngineClient } from '../../engine-api';
import { createHandRecorderStore } from '../hand';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { summarizeRecord } from './reviewHelpers';

/** Hero is the button with A K; the shorthand is the whole hand. */
async function heroNet(line: string): Promise<number | null> {
  const recorder = createHandRecorderStore({
    engine: createEngineClient({ mode: 'inline' }),
    repository: createStudyRepository(createMemoryStudyBackend()),
    autoLoadSaved: false,
  });
  recorder.setShorthandDraft(line);
  if (!recorder.applyShorthandLine()) throw new Error(recorder.shorthandErrorSignal.value ?? 'shorthand');
  const record = await recorder.saveCurrentHand();
  recorder.dispose();
  return summarizeRecord(record, false).heroNetBb;
}

describe('what hero won or lost in a saved hand', () => {
  it('gives back a bet nobody called', async () => {
    // Raise 2.5 and the big blind calls (pot 5.5); hero bets 12 and takes it.
    expect(await heroNet('f f f r2.5 f c / Kh9s4d / x b12 f')).toBe(3);
  });

  it('is the chips lost when hero folds', async () => {
    expect(await heroNet('f f f r2.5 f c / Kh9s4d / b4 f')).toBe(-2.5);
  });

  it('is unknown when the showdown was never settled', async () => {
    expect(await heroNet('f f f r2.5 f c / Kh9s4d / x x / 2c / x x / 7s / x x')).toBeNull();
  });
});
