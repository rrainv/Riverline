import type { RecordedSeatCount } from '../storage/types';
import { toRecordedSeatCount } from '../storage/types';
import { tokenizeActionShorthandLine } from '../shorthand';

export type ParsedHandHistoryResult =
  | {
      readonly ok: true;
      readonly site?: 'pokerstars' | 'ggpoker' | 'winamax' | 'ignition' | 'clubgg' | 'shorthand';
      readonly seatCount?: RecordedSeatCount;
      readonly heroPositionLabel?: string;
      readonly heroCards?: readonly [string, string];
      /** What each seat started with, in big blinds, by position name. */
      readonly stacksBbByPosition?: Readonly<Record<string, number>>;
      readonly revealedCardsByPosition?: Readonly<Record<string, readonly [string, string]>>;
      readonly tokens: readonly string[];
    }
  | {
      readonly ok: false;
      readonly lineNumber?: number;
      readonly message: string;
    };

function normalizeCard(rank: string, suit: string): string {
  return `${rank.toUpperCase()}${suit.toLowerCase()}`;
}

function positionSequenceForCount(count: number): readonly string[] {
  if (count <= 2) return ['BTN', 'BB'];
  if (count === 3) return ['BTN', 'SB', 'BB'];
  if (count === 4) return ['BTN', 'SB', 'BB', 'CO'];
  if (count === 5) return ['BTN', 'SB', 'BB', 'HJ', 'CO'];
  if (count === 6) return ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'];
  if (count === 7) return ['BTN', 'SB', 'BB', 'UTG', 'LJ', 'HJ', 'CO'];
  return ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'LJ', 'HJ', 'CO'];
}

function parseChipNumber(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

function parseMultiLineHandHistory(rawText: string): ParsedHandHistoryResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Extract big blind size from header: e.g. ($0.50/$1.00 USD) or (1,000/2,000)
  let bbUnit = 1;
  const stakesMatch = /(?:\$|€|₪)?([\d,]+(?:\.\d+)?)\s*\/\s*(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/.exec(
    lines[0] ?? '',
  );
  if (stakesMatch) {
    const parsedBb = parseChipNumber(stakesMatch[2]!);
    if (Number.isFinite(parsedBb) && parsedBb > 0) bbUnit = parsedBb;
  }

  let buttonSeatNum: number | null = null;
  for (const line of lines) {
    const btnMatch = /Seat\s+#?(\d+)\s+is\s+the\s+button/i.exec(line);
    if (btnMatch) {
      buttonSeatNum = Number(btnMatch[1]);
      break;
    }
  }

  const seats: { seatNum: number; name: string; stackBb: number }[] = [];
  for (const line of lines) {
    const seatMatch = /^Seat\s+(\d+):\s*(.+?)\s*\((?:\$|€|₪)?([\d.,]+)\s+in\s+chips/i.exec(line);
    if (seatMatch) {
      seats.push({
        seatNum: Number(seatMatch[1]),
        name: seatMatch[2]!.trim(),
        stackBb: Math.round((parseChipNumber(seatMatch[3]!) / bbUnit) * 10) / 10,
      });
    }
  }

  if (seats.length < 2) {
    return { ok: false, message: 'Could not detect seated players in hand history' };
  }

  const seatCount = toRecordedSeatCount(seats.length);
  const btnIdx =
    buttonSeatNum !== null
      ? Math.max(
          0,
          seats.findIndex((s) => s.seatNum === buttonSeatNum),
        )
      : 0;
  const orderedSeats = [...seats.slice(btnIdx), ...seats.slice(0, btnIdx)];
  const posNames = positionSequenceForCount(orderedSeats.length);
  const posByPlayerName = new Map<string, string>();
  const stacksBbByPosition: Record<string, number> = {};
  orderedSeats.forEach((s, idx) => {
    const pos = posNames[idx] ?? `S${idx + 1}`;
    posByPlayerName.set(s.name.toLowerCase(), pos);
    if (Number.isFinite(s.stackBb) && s.stackBb > 0) stacksBbByPosition[pos] = s.stackBb;
  });

  let heroCards: [string, string] | undefined;
  let heroPositionLabel: string | undefined;
  const revealedCardsByPosition: Record<string, readonly [string, string]> = {};
  const tokens: string[] = [];
  let inHoleCards = false;
  let inShowdown = false;

  for (const line of lines) {
    if (/^\*\*\*\s*HOLE CARDS\s*\*\*\*/i.test(line)) {
      inHoleCards = true;
      continue;
    }
    if (/^\*\*\*\s*SHOW\s*DOWN\s*\*\*\*/i.test(line)) {
      inShowdown = true;
      continue;
    }
    if (/^\*\*\*\s*SUMMARY\s*\*\*\*/i.test(line)) {
      break;
    }

    if (inShowdown) {
      const showMatch =
        /^(.+?):\s*shows\s*\[([2-9TJQKA])([shdc])\s+([2-9TJQKA])([shdc])\]/i.exec(line);
      if (showMatch) {
        const pos = posByPlayerName.get(showMatch[1]!.trim().toLowerCase());
        if (pos) {
          revealedCardsByPosition[pos] = [
            normalizeCard(showMatch[2]!, showMatch[3]!),
            normalizeCard(showMatch[4]!, showMatch[5]!),
          ];
        }
      }
      continue;
    }

    const dealtMatch = /^Dealt\s+to\s+(.+?)\s*\[([2-9TJQKA])([shdc])\s+([2-9TJQKA])([shdc])\]/i.exec(
      line,
    );
    if (dealtMatch) {
      const heroName = dealtMatch[1]!.trim().toLowerCase();
      heroCards = [
        normalizeCard(dealtMatch[2]!, dealtMatch[3]!),
        normalizeCard(dealtMatch[4]!, dealtMatch[5]!),
      ];
      heroPositionLabel = posByPlayerName.get(heroName);
      continue;
    }

    if (!inHoleCards) continue;

    const flopMatch =
      /^\*\*\*\s*FLOP\s*\*\*\*\s*\[([2-9TJQKA])([shdc])\s+([2-9TJQKA])([shdc])\s+([2-9TJQKA])([shdc])\]/i.exec(
        line,
      );
    if (flopMatch) {
      tokens.push(
        '/',
        `${normalizeCard(flopMatch[1]!, flopMatch[2]!)}${normalizeCard(flopMatch[3]!, flopMatch[4]!)}${normalizeCard(flopMatch[5]!, flopMatch[6]!)}`,
      );
      continue;
    }

    const turnOrRiverMatch =
      /^\*\*\*\s*(?:TURN|RIVER)\s*\*\*\*.*\[([2-9TJQKA])([shdc])\]\s*$/i.exec(line);
    if (turnOrRiverMatch) {
      tokens.push('/', normalizeCard(turnOrRiverMatch[1]!, turnOrRiverMatch[2]!));
      continue;
    }

    const actionMatch = /^(.+?):\s*(folds|checks|calls|bets|raises)\b(.*)$/i.exec(line);
    if (!actionMatch) continue;
    const playerPos = posByPlayerName.get(actionMatch[1]!.trim().toLowerCase());
    if (!playerPos) continue;
    const posPrefix = playerPos.toLowerCase();
    const verb = actionMatch[2]!.toLowerCase();
    const rest = actionMatch[3] ?? '';

    if (verb === 'folds') {
      tokens.push(posPrefix, 'f');
    } else if (verb === 'checks') {
      tokens.push(posPrefix, 'x');
    } else if (verb === 'calls') {
      tokens.push(posPrefix, 'c');
    } else if (/all-in/i.test(rest)) {
      tokens.push(posPrefix, 'allin');
    } else if (verb === 'bets') {
      const amtMatch = /(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/.exec(rest);
      const amt = amtMatch ? parseChipNumber(amtMatch[1]!) : bbUnit;
      const bb = Math.max(0.5, Math.round((amt / bbUnit) * 10) / 10);
      tokens.push(posPrefix, `b${bb}`);
    } else if (verb === 'raises') {
      const toMatch = /\bto\s+(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/i.exec(rest);
      const fallbackMatch = /(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/.exec(rest);
      const amt = toMatch
        ? parseChipNumber(toMatch[1]!)
        : fallbackMatch
          ? parseChipNumber(fallbackMatch[1]!)
          : bbUnit * 2;
      const bb = Math.max(2, Math.round((amt / bbUnit) * 10) / 10);
      tokens.push(posPrefix, `r${bb}`);
    }
  }

  if (tokens.length === 0) {
    return { ok: false, message: 'No valid actions found in hand history' };
  }

  return {
    ok: true,
    seatCount,
    heroPositionLabel,
    heroCards,
    stacksBbByPosition,
    ...(Object.keys(revealedCardsByPosition).length > 0 ? { revealedCardsByPosition } : {}),
    tokens,
  };
}

/**
 * Parses a PokerStars / GGPoker multi-line hand history or a loose shorthand note
 * (e.g. "BTN AhKd | btn:r2.5 sb:f bb:c / Qh7c2h") into Riverline shorthand tokens.
 */
function parseIgnitionHandHistory(rawText: string): ParsedHandHistoryResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let bbUnit = 1;
  const stakesMatch = /(?:\$|€|₪)?([\d,]+(?:\.\d+)?)\s*\/\s*(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/.exec(
    lines[0] ?? '',
  );
  if (stakesMatch) {
    const parsedBb = parseChipNumber(stakesMatch[2]!);
    if (Number.isFinite(parsedBb) && parsedBb > 0) bbUnit = parsedBb;
  }

  let seatTotal = 0;
  let heroPositionLabel: string | undefined;
  let heroCards: [string, string] | undefined;
  const tokens: string[] = [];
  let inHoleCards = false;

  const mapIgnitionPos = (rawPos: string): string => {
    const p = rawPos.toLowerCase();
    if (p.includes('dealer')) return 'BTN';
    if (p.includes('small blind')) return 'SB';
    if (p.includes('big blind')) return 'BB';
    if (p.includes('utg+1')) return 'UTG+1';
    if (p.includes('utg')) return 'UTG';
    if (p.includes('hijack') || p.includes('mp')) return 'HJ';
    if (p.includes('cutoff')) return 'CO';
    return 'BTN';
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^Seat\s+\d+:/i.test(line)) {
      seatTotal += 1;
      if (/\[ME\]/i.test(line)) {
        heroPositionLabel = mapIgnitionPos(line);
      }
      continue;
    }
    if (/^\*\*\*\s*HOLE CARDS\s*\*\*\*/i.test(line)) {
      inHoleCards = true;
      continue;
    }
    if (/^\*\*\*\s*SUMMARY\s*\*\*\*/i.test(line)) {
      break;
    }
    const streetMatch = /^\*\*\*\s*(FLOP|TURN|RIVER)\s*\*\*\*\s*(?:\[([^\]]+)\])?(?:\s*\[([^\]]+)\])?/i.exec(
      line,
    );
    if (streetMatch) {
      const cardStr = streetMatch[3] ?? streetMatch[2] ?? '';
      const cards = cardStr.match(/[2-9TJQKA][shdc]/gi);
      if (cards && cards.length > 0) {
        tokens.push('/');
        tokens.push(cards.map((c) => normalizeCard(c[0]!, c[1]!)).join(''));
      }
      continue;
    }
    if (!inHoleCards) continue;

    const dealMatch = /\[ME\]\s*:\s*Card dealt to a spot\s*\[([2-9TJQKA])([shdc])\s+([2-9TJQKA])([shdc])\]/i.exec(
      line,
    );
    if (dealMatch) {
      heroCards = [
        normalizeCard(dealMatch[1]!, dealMatch[2]!),
        normalizeCard(dealMatch[3]!, dealMatch[4]!),
      ];
      if (!heroPositionLabel) heroPositionLabel = mapIgnitionPos(line);
      continue;
    }

    const actMatch = /^([^:]+):\s*(Folds|Checks|Calls|Bets|Raises|All-in(?:\(raise\))?)(.*)$/i.exec(
      line,
    );
    if (actMatch) {
      const verb = actMatch[2]!.toLowerCase();
      const rest = actMatch[3] ?? '';
      if (verb === 'folds') {
        tokens.push('f');
      } else if (verb === 'checks') {
        tokens.push('x');
      } else if (verb === 'calls') {
        tokens.push('c');
      } else if (verb.startsWith('all-in')) {
        tokens.push('ai');
      } else if (verb === 'bets' || verb === 'raises') {
        const toMatch = /to\s*(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/i.exec(rest);
        const amtMatch = /(?:\$|€|₪)?([\d,]+(?:\.\d+)?)/.exec(rest);
        const rawAmt = toMatch ? parseChipNumber(toMatch[1]!) : amtMatch ? parseChipNumber(amtMatch[1]!) : 0;
        const bbVal = Math.max(0.5, Math.round((rawAmt / bbUnit) * 10) / 10);
        tokens.push(`${verb === 'bets' ? 'b' : 'r'}${bbVal}`);
      }
    }
  }

  if (seatTotal < 2) {
    return { ok: false, lineNumber: 1, message: 'Line 1: Could not detect seated players in Ignition/Bovada hand' };
  }
  if (tokens.length === 0) {
    return { ok: false, lineNumber: lines.length, message: `Line ${lines.length}: No valid actions found in Ignition/Bovada hand` };
  }

  return {
    ok: true,
    site: 'ignition',
    seatCount: seatTotal > 6 ? 8 : 6,
    heroPositionLabel,
    heroCards,
    tokens,
  };
}

export function parseHandHistoryText(rawText: string): ParsedHandHistoryResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, lineNumber: 1, message: 'Empty hand history' };
  }

  if (/^(?:Ignition|Bovada)\s+Hand\s+#/i.test(trimmed) || /Card dealt to a spot/i.test(trimmed)) {
    return parseIgnitionHandHistory(trimmed);
  }

  if (/\*\*\*\s*HOLE CARDS\s*\*\*\*|Seat\s+\d+:/i.test(trimmed)) {
    const res = parseMultiLineHandHistory(trimmed);
    if (res.ok) {
      const site = /^ClubGG/i.test(trimmed)
        ? 'clubgg'
        : /^GGPoker/i.test(trimmed)
          ? 'ggpoker'
          : /^Winamax/i.test(trimmed)
            ? 'winamax'
            : 'pokerstars';
      return { ...res, site };
    }
    return res;
  }

  let heroPositionLabel: string | undefined;
  let heroCards: [string, string] | undefined;
  let actionText = trimmed;

  const pipeIdx = trimmed.indexOf('|');
  if (pipeIdx !== -1) {
    const header = trimmed.slice(0, pipeIdx).trim();
    actionText = trimmed.slice(pipeIdx + 1).trim();
    const posMatch = /\b(BTN|SB|BB|UTG\+1|UTG|HJ|CO|MP)\b/i.exec(header);
    if (posMatch) {
      heroPositionLabel = posMatch[1]!.toUpperCase();
    }
    const cardsMatch = /\b([2-9TJQKA])([shdc])\s*([2-9TJQKA])([shdc])\b/i.exec(header);
    if (cardsMatch) {
      heroCards = [
        normalizeCard(cardsMatch[1]!, cardsMatch[2]!),
        normalizeCard(cardsMatch[3]!, cardsMatch[4]!),
      ];
    }
  }

  const tokens = tokenizeActionShorthandLine(actionText);
  if (tokens.length === 0) {
    return { ok: false, message: 'No valid actions found' };
  }

  return {
    ok: true,
    heroPositionLabel,
    heroCards,
    tokens,
  };
}

export function splitMultiHandHistory(rawText: string): readonly string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const chunks = trimmed
    .split(/(?=^(?:PokerStars|GGPoker|ClubGG|Ignition|Bovada|Poker|Winamax)\s+(?:Zoom\s+)?Hand\s+#)/mi)
    .map((c) => c.trim())
    .filter(Boolean);
  return chunks.length > 0 ? chunks : [trimmed];
}

export function parseBatchHandHistory(rawText: string): readonly ParsedHandHistoryResult[] {
  return splitMultiHandHistory(rawText).map((chunk) => parseHandHistoryText(chunk));
}
