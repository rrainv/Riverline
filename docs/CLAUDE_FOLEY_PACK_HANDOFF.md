# Riverline Acoustic Foley Pack — Handoff for Claude

## Goal
Replace Riverline's synthesized WebAudio fallback cues with **7 real, crisp, CC0-licensed acoustic poker foley clips** (wood, felt, linen cards, ceramic clay chips, soft brass bell), normalized and trimmed for instant tactile feedback.

The audio loader infrastructure is **already built and merged** on `main` (`src/domain/audio/tableAudio.ts`).

---

## 1. Exact Files to Deliver
Place all 7 clips in `public/assets/audio/` as **mono or stereo `.ogg` (Opus/Vorbis, 44.1 kHz or 48 kHz)**, trimmed tightly with **zero leading silence** (`< 5 ms` attack):

| File | Cue ID | Target Sound | Target Length |
|---|---|---|---|
| `public/assets/audio/card.ogg` | `card` | Crisp linen card snap / felt slide | `50–120 ms` |
| `public/assets/audio/chip.ogg` | `chip` | Realistic 2–3 ceramic/clay casino chip clink | `80–180 ms` |
| `public/assets/audio/check.ogg` | `check` | Warm double-tap knuckle knock on padded felt/wood rail | `120–220 ms` |
| `public/assets/audio/fold.ogg` | `fold` | Soft card muck / sweep across felt | `80–180 ms` |
| `public/assets/audio/confirm.ogg` | `confirm` | Subtle tactile wood/brass click (not harsh UI beep) | `40–90 ms` |
| `public/assets/audio/win.ogg` | `win` | Soft warm brass chime / bullseye bell (0.00 bb EV match or won pot) | `250–500 ms` |
| `public/assets/audio/warn.ogg` | `warn` | Soft muted low wood thump (non-jarring mistake/leak cue) | `90–160 ms` |

### Audio Quality Constraints
- **Licence:** **CC0 (Public Domain)** ONLY (e.g., Kenney Casino Audio Pack CC0, Freesound CC0 filter). Never CC-BY-NC or restricted licences.
- **Loudness:** Normalize to approximately `-16` to `-18 LUFS` (peak `<= -1 dBFS`) so `playTableSound` at default gain `0.35` sits gently beneath music or voice chat.
- **Size:** Keep each `.ogg` under `35 KB` (total pack `< 200 KB`).

---

## 2. How to Source & Process (Suggested Workflow)
1. Browse CC0 poker/casino foley packs (e.g., Kenney "Casino Audio" CC0 or Freesound filtered by `License: Creative Commons 0`).
2. Audition and pick clean, dry recordings (no background room hiss or reverb tail).
3. Trim leading silence and convert with `ffmpeg`:
   ```bash
   ffmpeg -i raw_card.wav -af "silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-17:TP=-1.5:LRA=7" -c:a libvorbis -q:a 5 public/assets/audio/card.ogg
   ```
4. Repeat for all 7 cues.

---

## 3. Code Wiring (2-Minute Step)
1. In `src/main.tsx` (after app mount, non-blocking), preload all 7 cues using the already-exported helper in `src/domain/audio/tableAudio.ts`:
   ```ts
   import { preloadFoleyClip, type TableSoundCue } from './domain/audio/tableAudio';

   const FOLEY_CUES: readonly TableSoundCue[] = ['card', 'chip', 'check', 'fold', 'confirm', 'win', 'warn'];
   for (const cue of FOLEY_CUES) {
     void preloadFoleyClip(cue);
   }
   ```
2. Record the exact CC0 source URLs and author/pack attribution in `src/ui/rooms/settings/SettingsAboutSection.tsx` (`THIRD_PARTY_LICENCES`) and `THIRD_PARTY.md` (if present).

---

## 4. Verification Gates
Run all project gates before committing:
```powershell
npm run check:raw
npm run check:copy
npm run typecheck
npm test
npm run build
```
Then open the app, enable **Sound effects** in Settings, and test dealing a hand, checking, betting chips, folding, and hitting a bullseye in Quick Drill.
