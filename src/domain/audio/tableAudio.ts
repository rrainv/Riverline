import { appearanceSignal } from '../appearance';

export type TableSoundCue = 'chip' | 'card' | 'check' | 'fold' | 'confirm' | 'win' | 'warn';

let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuffer: AudioBuffer | null = null;
const foleyBufferCache = new Map<TableSoundCue, AudioBuffer | 'missing'>();
const foleyVolumeByCue: Partial<Record<TableSoundCue, number>> = {};

/** Configure per-cue playback gain (0..1) for real acoustic foley recordings (#10). */
export function setTableSoundVolume(cue: TableSoundCue, volume: number): void {
  foleyVolumeByCue[cue] = Math.max(0, Math.min(1, volume));
}

/** Preload an optional CC0 acoustic foley clip from public/assets/audio/<cue>.ogg. */
export async function preloadFoleyClip(cue: TableSoundCue, url = `/assets/audio/${cue}.ogg`): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  const ctx = getSharedAudioContext();
  if (!ctx || typeof ctx.decodeAudioData !== 'function') return false;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      foleyBufferCache.set(cue, 'missing');
      return false;
    }
    const arr = await res.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr);
    foleyBufferCache.set(cue, decoded);
    return true;
  } catch {
    foleyBufferCache.set(cue, 'missing');
    return false;
  }
}

export function resetTableAudioContextForTest(): void {
  sharedAudioCtx = null;
  sharedNoiseBuffer = null;
  foleyBufferCache.clear();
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

  const cachedFoley = foleyBufferCache.get(cue);
  if (cachedFoley && cachedFoley !== 'missing' && typeof ctx.createBufferSource === 'function') {
    try {
      const src = ctx.createBufferSource();
      src.buffer = cachedFoley;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(foleyVolumeByCue[cue] ?? 0.35, ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(ctx.currentTime);
      return true;
    } catch {
      // Fall through to WebAudio synthesis
    }
  }

  try {
    if (cue === 'card') {
      // Crisp linen card snap + soft felt slide tail
      if (!playFilteredNoise(ctx, 1100, 2600, 1.6, 0.048, 0.06, 'bandpass')) {
        playDampedTone(ctx, 360, 'sine', 0, 0.045, 0.04);
      } else {
        playFilteredNoise(ctx, 620, 340, 0.8, 0.055, 0.028, 'lowpass');
      }
      return true;
    }

    if (cue === 'chip') {
      // 3-partial ceramic/clay casino chip clink
      playDampedTone(ctx, 2550, 'triangle', 0, 0.024, 0.048, 2050);
      playDampedTone(ctx, 3780, 'sine', 0.014, 0.026, 0.036, 3100);
      playDampedTone(ctx, 5120, 'sine', 0.022, 0.018, 0.02, 4400);
      return true;
    }

    if (cue === 'check') {
      // Warm double-tap on felt/wood rail
      playDampedTone(ctx, 185, 'sine', 0, 0.036, 0.068, 92);
      playDampedTone(ctx, 165, 'sine', 0.078, 0.036, 0.052, 88);
      return true;
    }

    if (cue === 'fold') {
      if (!playFilteredNoise(ctx, 420, 140, 0.9, 0.065, 0.045, 'lowpass')) {
        playDampedTone(ctx, 210, 'sine', 0, 0.05, 0.03, 120);
      }
      return true;
    }

    if (cue === 'win') {
      // Subtle warm brass-chime fifth (C5 -> G5)
      playDampedTone(ctx, 523.25, 'sine', 0, 0.14, 0.045);
      playDampedTone(ctx, 783.99, 'triangle', 0.055, 0.18, 0.038);
      return true;
    }

    if (cue === 'warn') {
      // Soft muted wood thump (non-jarring leak cue)
      playDampedTone(ctx, 220, 'triangle', 0, 0.08, 0.042, 145);
      return true;
    }

    // 'confirm'
    playDampedTone(ctx, 540, 'triangle', 0, 0.038, 0.04, 460);
    return true;
  } catch {
    return false;
  }
}
