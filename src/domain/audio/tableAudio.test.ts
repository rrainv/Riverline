import { afterEach, describe, expect, it, vi } from 'vitest';
import { playTableSound, resetTableAudioContextForTest, type TableSoundCue } from './tableAudio';

describe('tableAudio', () => {
  afterEach(() => {
    resetTableAudioContextForTest();
    vi.unstubAllGlobals();
  });

  it('returns false safely when soundEffects is disabled or AudioContext is unavailable', () => {
    expect(playTableSound('chip')).toBe(false);
    expect(playTableSound('confirm', true)).toBe(false);
  });

  it('reuses a shared AudioContext across all 5 tactile cues when forced/enabled', () => {
    let ctxCreations = 0;
    const makeParam = () => ({
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      sampleRate = 44100;
      destination = {};
      constructor() {
        ctxCreations += 1;
      }
      createOscillator() {
        return { type: 'sine', frequency: makeParam(), connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      }
      createGain() {
        return { gain: makeParam(), connect: vi.fn() };
      }
      createBuffer() {
        return { getChannelData: () => new Float32Array(512) };
      }
      createBufferSource() {
        return { buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      }
      createBiquadFilter() {
        return { type: 'bandpass', Q: makeParam(), frequency: makeParam(), connect: vi.fn() };
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);

    const cues: TableSoundCue[] = ['card', 'chip', 'check', 'fold', 'confirm'];
    for (const cue of cues) {
      expect(playTableSound(cue, true)).toBe(true);
    }
    expect(ctxCreations).toBe(1);
  });
});
