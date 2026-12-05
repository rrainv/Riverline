import { appearanceSignal } from '../appearance';

export type TableSoundCue = 'chip' | 'card' | 'check' | 'fold' | 'confirm';

let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuffer: AudioBuffer | null = null;

export function resetTableAudioContextForTest(): void {
  sharedAudioCtx = null;
  sharedNoiseBuffer = null;
}

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    if (sharedAudioCtx.state === 'suspended' && typeof sharedAudioCtx.resume === 'function') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof AudioCtx !== 'function') return null;
  try {
    sharedAudioCtx = new AudioCtx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return sharedNoiseBuffer;
  }
  if (typeof ctx.createBuffer !== 'function') return null;
  const length = Math.max(256, Math.floor(ctx.sampleRate * 0.12));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic LCG white noise so audio synthesis never relies on Math.random in tests
  let seed = 0x51a7b3c9;
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  sharedNoiseBuffer = buffer;
  return buffer;
}

function playFilteredNoise(
  ctx: AudioContext,
  startFreq: number,
  endFreq: number,
  q: number,
  durationSec: number,
  peakGain: number,
  filterType: BiquadFilterType = 'bandpass',
): boolean {
  const noise = getNoiseBuffer(ctx);
  if (!noise || typeof ctx.createBufferSource !== 'function' || typeof ctx.createBiquadFilter !== 'function') {
    return false;
  }
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.Q.setValueAtTime(q, ctx.currentTime);
  filter.frequency.setValueAtTime(startFreq, ctx.currentTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), ctx.currentTime + durationSec);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(peakGain, ctx.currentTime + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(ctx.currentTime);
  src.stop(ctx.currentTime + durationSec + 0.01);
  return true;
}

function playDampedTone(
  ctx: AudioContext,
  freq: number,
  type: OscillatorType,
  delaySec: number,
  durationSec: number,
  peakGain: number,
  endFreq?: number,
): void {
  const t0 = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + durationSec);
  }
  gain.gain.setValueAtTime(peakGain, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + durationSec + 0.01);
}

/**
 * Plays a warm, tactile, non-intrusive acoustic foley cue using a shared Web Audio context.
 * Gain is capped <= 0.08 with zero external asset dependencies.
 */
export function playTableSound(cue: TableSoundCue, force = false): boolean {
  if (!force && !appearanceSignal.value.soundEffects) return false;
  const ctx = getSharedAudioContext();
  if (!ctx) return false;

  try {
    if (cue === 'card') {
      if (!playFilteredNoise(ctx, 900, 2200, 1.4, 0.055, 0.06, 'bandpass')) {
        playDampedTone(ctx, 360, 'sine', 0, 0.045, 0.04);
      }
      return true;
    }

    if (cue === 'chip') {
      // Twin ceramic/clay chip clink
      playDampedTone(ctx, 2400, 'triangle', 0, 0.022, 0.045, 1950);
      playDampedTone(ctx, 3550, 'sine', 0.018, 0.024, 0.035, 2900);
      return true;
    }

    if (cue === 'check') {
      // Soft double-tap on felt/wood
      playDampedTone(ctx, 185, 'sine', 0, 0.035, 0.065, 95);
      playDampedTone(ctx, 165, 'sine', 0.075, 0.035, 0.05, 90);
      return true;
    }

    if (cue === 'fold') {
      if (!playFilteredNoise(ctx, 420, 140, 0.9, 0.065, 0.045, 'lowpass')) {
        playDampedTone(ctx, 210, 'sine', 0, 0.05, 0.03, 120);
      }
      return true;
    }

    // 'confirm'
    playDampedTone(ctx, 520, 'triangle', 0, 0.038, 0.04, 440);
    return true;
  } catch {
    return false;
  }
}
