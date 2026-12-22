// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  playTableSound,
  preloadTableSounds,
  resetTableAudioContextForTest,
  TABLE_SOUND_CUES,
} from './tableAudio';

function stubAudio(available: ReadonlySet<string>) {
  let ctxCreations = 0;
  const started: number[] = [];
  const makeParam = () => ({ setValueAtTime: vi.fn() });
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    constructor() {
      ctxCreations += 1;
    }
    createGain() {
      return { gain: makeParam(), connect: vi.fn() };
    }
    createBufferSource() {
      return { buffer: null, connect: vi.fn(), start: () => started.push(1) };
    }
    decodeAudioData(arr: ArrayBuffer) {
      return Promise.resolve({ length: arr.byteLength });
    }
  }
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve({
      ok: available.has(url),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    }),
  );
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('fetch', fetchMock);
  return { started, fetchMock, contexts: () => ctxCreations };
}

describe('tableAudio', () => {
  afterEach(() => {
    resetTableAudioContextForTest();
    vi.unstubAllGlobals();
  });

  it('stays silent when sound effects are off or no clip is loaded', () => {
    expect(playTableSound('chip')).toBe(false);
    expect(playTableSound('confirm', true)).toBe(false);
  });

  it('plays every recorded cue from one shared context once the pack is preloaded', async () => {
    const all = new Set(TABLE_SOUND_CUES.map((cue) => `/assets/audio/${cue}.ogg`));
    const audio = stubAudio(all);

    expect(await preloadTableSounds()).toEqual(TABLE_SOUND_CUES.map(() => true));
    await preloadTableSounds();
    expect(audio.fetchMock).toHaveBeenCalledTimes(TABLE_SOUND_CUES.length);

    for (const cue of TABLE_SOUND_CUES) {
      expect(playTableSound(cue, true)).toBe(true);
    }
    expect(audio.started).toHaveLength(TABLE_SOUND_CUES.length);
    expect(audio.contexts()).toBe(1);
  });

  it('never synthesizes a stand-in for a clip that failed to load', async () => {
    const audio = stubAudio(new Set(['/assets/audio/card.ogg']));
    await preloadTableSounds();

    expect(playTableSound('card', true)).toBe(true);
    expect(playTableSound('win', true)).toBe(false);
    expect(audio.started).toHaveLength(1);
  });
});
