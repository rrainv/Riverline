import { appearanceSignal } from '../appearance';

export type TableSoundCue = 'chip' | 'card' | 'check' | 'fold' | 'confirm' | 'win' | 'warn';

let sharedAudioCtx: AudioContext | null = null;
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

export const TABLE_SOUND_CUES: readonly TableSoundCue[] = ['card', 'chip', 'check', 'fold', 'confirm', 'win', 'warn'];

/** Preload every cue once; later calls reuse the first run. */
let packPreload: Promise<boolean[]> | null = null;
export function preloadTableSounds(): Promise<boolean[]> {
  packPreload ??= Promise.all(TABLE_SOUND_CUES.map((cue) => preloadFoleyClip(cue)));
  return packPreload;
}

export function resetTableAudioContextForTest(): void {
  sharedAudioCtx = null;
  foleyBufferCache.clear();
  packPreload = null;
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

/** Handling sounds repeat all evening; no two real cards land alike, so each play shifts slightly in pitch. */
const VARIED: ReadonlySet<TableSoundCue> = new Set(['card', 'chip', 'check', 'fold']);
const PITCH_SPREAD = 0.05;

/**
 * Plays one recorded CC0 foley clip (Kenney Casino Audio / Impact Sounds) through a shared Web Audio context.
 * Silent, and returns false, until the clip has been preloaded: there is no synthesized fallback (DECISIONS B11).
 */
export function playTableSound(cue: TableSoundCue, force = false): boolean {
  if (!force && !appearanceSignal.value.soundEffects) return false;
  const cachedFoley = foleyBufferCache.get(cue);
  if (!cachedFoley || cachedFoley === 'missing') return false;
  const ctx = getSharedAudioContext();
  if (!ctx || typeof ctx.createBufferSource !== 'function') return false;
  try {
    const src = ctx.createBufferSource();
    src.buffer = cachedFoley;
    if (VARIED.has(cue) && src.playbackRate) {
      src.playbackRate.value = 1 + (Math.random() * 2 - 1) * PITCH_SPREAD;
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(foleyVolumeByCue[cue] ?? 0.35, ctx.currentTime);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime);
    return true;
  } catch {
    return false;
  }
}
