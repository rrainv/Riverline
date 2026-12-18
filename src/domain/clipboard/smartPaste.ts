import { parseSpotFromText, type ParsedSpotIntent } from '../../engine-api';
import { parseHandHistoryText } from '../hand/handHistoryParser';

export type SmartPasteDetection =
  | { readonly kind: 'hand_history'; readonly rawText: string; readonly summary: string }
  | { readonly kind: 'spot_intent'; readonly intent: ParsedSpotIntent };

/**
 * Inspects plain text pasted outside an editable field (`Ctrl+V` anywhere in Riverline).
 * Recognizes PokerStars/GGPoker/Ignition hand histories as well as natural-language
 * equity, multiway, push/fold, and solver queries in EN/RU/HE.
 */
export function detectSmartPaste(rawText: string): SmartPasteDetection | null {
  const trimmed = rawText.trim();
  if (trimmed.length < 4 || trimmed.length > 40_000) return null;

  // 1. Check multi-line hand history first
  if (trimmed.includes('\n') && trimmed.length >= 60) {
    const parsed = parseHandHistoryText(trimmed);
    if (parsed.ok) {
      const heroText = parsed.heroCards && parsed.heroCards.length === 2 ? parsed.heroCards.join(' ') : '';
      const posText = parsed.heroPositionLabel ?? '';
      const summary = [parsed.site, posText, heroText].filter(Boolean).join(' · ');
      return {
        kind: 'hand_history',
        rawText: trimmed,
        summary: summary || 'Hand history',
      };
    }
  }

  // 2. Single-line natural language spot query
  if (!trimmed.includes('\n') && trimmed.length <= 160) {
    const intent = parseSpotFromText(trimmed);
    if (intent) {
      return { kind: 'spot_intent', intent };
    }
  }

  return null;
}
