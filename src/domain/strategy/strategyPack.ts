import {
  createStrategyContext,
  decisionFamilyForSpotRow,
  defaultOpenerForSpotRow,
  getStrategyFamily,
  isPreflopHandClass,
  isSpotMapCellPossible,
  positionsForTableSize,
  PREFLOP_HAND_CLASSES,
  PREFLOP_MATRIX_RANKS,
  strategyContextKey,
  STRATEGY_FAMILIES,
  STRATEGY_TABLE_SIZES,
  type StrategyActionType,
  type StrategyEvidenceEntry,
  type StrategyFamilyId,
  type StrategySpotRowId,
  type StrategyStackDepthBb,
  type StrategyTableSize,
} from '../../engine-api';

export type StarterStrategyProfileId = 'pagum_mtt' | 'sixmax_100bb_tag' | 'home_game_50bb';

export interface StarterStrategyProfileSpec {
  readonly id: StarterStrategyProfileId;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly rfiCutoffsByPosition: Readonly<Record<string, Readonly<Record<StrategyFamilyId, number>>>>;
}

export const STARTER_STRATEGY_PROFILES: readonly StarterStrategyProfileSpec[] = Object.freeze([
  {
    id: 'pagum_mtt',
    labelKey: 'strategy.pack.profile.pagum_mtt',
    descriptionKey: 'strategy.pack.profile.pagum_mttDesc',
    // Value-weighted live loose-passive tournament opens (trims low-equity offsuit steals, keeps suited/broadway value)
    rfiCutoffsByPosition: {
      UTG: { pairs: 6, suited_aces: 3, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: -1, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      'UTG+1': { pairs: 7, suited_aces: 4, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      LJ: { pairs: 7, suited_aces: 5, suited_kings: 2, suited_queens_jacks: 2, suited_connectors: 1, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
      HJ: { pairs: 8, suited_aces: 6, suited_kings: 3, suited_queens_jacks: 2, suited_connectors: 1, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
      CO: { pairs: 10, suited_aces: 11, suited_kings: 5, suited_queens_jacks: 4, suited_connectors: 3, suited_one_gappers: 1, offsuit_aces: 3, offsuit_broadways: 2 },
      BTN: { pairs: 12, suited_aces: 11, suited_kings: 8, suited_queens_jacks: 6, suited_connectors: 4, suited_one_gappers: 2, offsuit_aces: 5, offsuit_broadways: 4 },
      SB: { pairs: 11, suited_aces: 10, suited_kings: 6, suited_queens_jacks: 4, suited_connectors: 3, suited_one_gappers: 1, offsuit_aces: 4, offsuit_broadways: 3 },
    },
  },
  {
    id: 'sixmax_100bb_tag',
    labelKey: 'strategy.pack.profile.sixmax_100bb_tag',
    descriptionKey: 'strategy.pack.profile.sixmax_100bb_tagDesc',
    rfiCutoffsByPosition: {
      UTG: { pairs: 7, suited_aces: 3, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      'UTG+1': { pairs: 7, suited_aces: 4, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      LJ: { pairs: 8, suited_aces: 6, suited_kings: 3, suited_queens_jacks: 2, suited_connectors: 1, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
      HJ: { pairs: 8, suited_aces: 7, suited_kings: 3, suited_queens_jacks: 2, suited_connectors: 2, suited_one_gappers: 0, offsuit_aces: 2, offsuit_broadways: 1 },
      CO: { pairs: 10, suited_aces: 11, suited_kings: 5, suited_queens_jacks: 4, suited_connectors: 4, suited_one_gappers: 2, offsuit_aces: 3, offsuit_broadways: 3 },
      BTN: { pairs: 12, suited_aces: 11, suited_kings: 10, suited_queens_jacks: 8, suited_connectors: 5, suited_one_gappers: 4, offsuit_aces: 8, offsuit_broadways: 5 },
      SB: { pairs: 12, suited_aces: 11, suited_kings: 7, suited_queens_jacks: 5, suited_connectors: 4, suited_one_gappers: 3, offsuit_aces: 6, offsuit_broadways: 4 },
    },
  },
  {
    id: 'home_game_50bb',
    labelKey: 'strategy.pack.profile.home_game_50bb',
    descriptionKey: 'strategy.pack.profile.home_game_50bbDesc',
    rfiCutoffsByPosition: {
      UTG: { pairs: 6, suited_aces: 3, suited_kings: 1, suited_queens_jacks: 1, suited_connectors: -1, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      'UTG+1': { pairs: 7, suited_aces: 4, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: -1, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
      LJ: { pairs: 7, suited_aces: 5, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
      HJ: { pairs: 8, suited_aces: 6, suited_kings: 2, suited_queens_jacks: 2, suited_connectors: 1, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
      CO: { pairs: 9, suited_aces: 10, suited_kings: 4, suited_queens_jacks: 3, suited_connectors: 3, suited_one_gappers: 1, offsuit_aces: 3, offsuit_broadways: 2 },
      BTN: { pairs: 11, suited_aces: 11, suited_kings: 8, suited_queens_jacks: 7, suited_connectors: 4, suited_one_gappers: 3, offsuit_aces: 6, offsuit_broadways: 4 },
      SB: { pairs: 11, suited_aces: 10, suited_kings: 6, suited_queens_jacks: 4, suited_connectors: 3, suited_one_gappers: 2, offsuit_aces: 5, offsuit_broadways: 3 },
    },
  },
]);

export interface StrategyPackSpotPayload {
  readonly rowId: StrategySpotRowId;
  readonly position: string;
  readonly raiseHands: readonly string[];
  readonly callHands?: readonly string[];
}

export interface StrategyPackDocument {
  readonly schemaVersion: 1;
  readonly kind: 'riverline-strategy-pack';
  readonly name: string;
  readonly tableSize: StrategyTableSize;
  readonly stackDepthBb: StrategyStackDepthBb;
  readonly spots: readonly StrategyPackSpotPayload[];
}

export interface StrategyPackParseResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly spots: readonly StrategyPackSpotPayload[];
  readonly totalRules: number;
}

const VALID_POSITIONS = new Set(STRATEGY_TABLE_SIZES.flatMap(positionsForTableSize));
const RANK_ORDER = PREFLOP_MATRIX_RANKS;

function expandHandClassToken(rawToken: string): readonly string[] {
  const token = rawToken.trim();
  if (!token) return [];
  if (isPreflopHandClass(token)) return [token];

  // Pair range: 77+ or 55-99
  const pairPlus = /^([AKQJT98765432])\1\+$/.exec(token);
  if (pairPlus) {
    const startIdx = RANK_ORDER.indexOf(pairPlus[1] as (typeof RANK_ORDER)[number]);
    if (startIdx < 0) return [];
    const out: string[] = [];
    for (let i = 0; i <= startIdx; i += 1) {
      out.push(`${RANK_ORDER[i]}${RANK_ORDER[i]}`);
    }
    return out;
  }

  const pairDash = /^([AKQJT98765432])\1-([AKQJT98765432])\2$/.exec(token);
  if (pairDash) {
    const a = RANK_ORDER.indexOf(pairDash[1] as (typeof RANK_ORDER)[number]);
    const b = RANK_ORDER.indexOf(pairDash[2] as (typeof RANK_ORDER)[number]);
    if (a < 0 || b < 0) return [];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const out: string[] = [];
    for (let i = lo; i <= hi; i += 1) {
      out.push(`${RANK_ORDER[i]}${RANK_ORDER[i]}`);
    }
    return out;
  }

  // Non-pair plus: AJs+, KQo+
  const nonPairPlus = /^([AKQJT98765432])([AKQJT98765432])([so])\+$/.exec(token);
  if (nonPairPlus) {
    const hi = RANK_ORDER.indexOf(nonPairPlus[1] as (typeof RANK_ORDER)[number]);
    const lo = RANK_ORDER.indexOf(nonPairPlus[2] as (typeof RANK_ORDER)[number]);
    const suit = nonPairPlus[3]!;
    if (hi < 0 || lo <= hi) return [];
    const out: string[] = [];
    for (let j = hi + 1; j <= lo; j += 1) {
      out.push(`${RANK_ORDER[hi]}${RANK_ORDER[j]}${suit}`);
    }
    return out;
  }

  // Non-pair range with same high card: A5s-A2s or KQo-KTo
  const nonPairDash = /^([AKQJT98765432])([AKQJT98765432])([so])-\1([AKQJT98765432])\3$/.exec(token);
  if (nonPairDash) {
    const hi = RANK_ORDER.indexOf(nonPairDash[1] as (typeof RANK_ORDER)[number]);
    const a = RANK_ORDER.indexOf(nonPairDash[2] as (typeof RANK_ORDER)[number]);
    const b = RANK_ORDER.indexOf(nonPairDash[4] as (typeof RANK_ORDER)[number]);
    const suit = nonPairDash[3]!;
    if (hi < 0 || a <= hi || b <= hi) return [];
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    const out: string[] = [];
    for (let j = start; j <= end; j += 1) {
      out.push(`${RANK_ORDER[hi]}${RANK_ORDER[j]}${suit}`);
    }
    return out;
  }

  return [];
}

/**
 * Parses either a structured JSON StrategyPackDocument or shorthand lines like:
 * `UTG: 77+, AJs+, KQo; CO: 44+, A2s+, K9s+, ATo+; BTN: 22+, A2s+, K5s+, Q8s+`
 */
export function parseStrategyPackInput(rawInput: string): StrategyPackParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty strategy input.', spots: [], totalRules: 0 };
  }

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<StrategyPackDocument>;
      if (parsed.kind !== 'riverline-strategy-pack' || parsed.schemaVersion !== 1 || !Array.isArray(parsed.spots)) {
        return { ok: false, error: 'Invalid strategy pack JSON header.', spots: [], totalRules: 0 };
      }
      const spots: StrategyPackSpotPayload[] = [];
      let totalRules = 0;
      for (const s of parsed.spots) {
        if (!s || typeof s.position !== 'string' || !VALID_POSITIONS.has(s.position)) continue;
        const rowId: StrategySpotRowId =
          s.rowId === 'facing_early_open' || s.rowId === 'facing_late_open' || s.rowId === 'facing_3bet'
            ? s.rowId
            : 'first_in';
        const raiseHands: string[] = Array.isArray(s.raiseHands)
          ? [...new Set((s.raiseHands as unknown[]).filter((h): h is string => typeof h === 'string' && isPreflopHandClass(h)))]
          : [];
        const callHands: string[] = Array.isArray(s.callHands)
          ? [...new Set((s.callHands as unknown[]).filter((h): h is string => typeof h === 'string' && isPreflopHandClass(h)))]
          : [];
        if (raiseHands.length === 0 && callHands.length === 0) continue;
        spots.push({ rowId, position: s.position, raiseHands, callHands });
        totalRules += raiseHands.length + callHands.length;
      }
      if (spots.length === 0) {
        return { ok: false, error: 'No valid spots found in strategy pack JSON.', spots: [], totalRules: 0 };
      }
      return { ok: true, spots, totalRules };
    } catch {
      return { ok: false, error: 'Could not parse strategy pack JSON.', spots: [], totalRules: 0 };
    }
  }

  // Shorthand format: `UTG: 77+, AJs+, KQo; BTN: 22+, A2s+`
  const segments = trimmed
    .split(/[\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const spots: StrategyPackSpotPayload[] = [];
  let totalRules = 0;

  for (const seg of segments) {
    const colonIdx = seg.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawPos = seg.slice(0, colonIdx).trim().toUpperCase();
    if (!VALID_POSITIONS.has(rawPos)) continue;
    const tokens = seg
      .slice(colonIdx + 1)
      .split(/[\s,]+/)
      .map((tk) => tk.trim())
      .filter(Boolean);
    const expanded = new Set<string>();
    for (const tk of tokens) {
      for (const hc of expandHandClassToken(tk)) {
        expanded.add(hc);
      }
    }
    if (expanded.size === 0) continue;
    const raiseHands = [...expanded];
    spots.push({ rowId: 'first_in', position: rawPos, raiseHands });
    totalRules += raiseHands.length;
  }

  if (spots.length === 0) {
    return {
      ok: false,
      error: 'Expected lines like "UTG: 77+, AJs+, KQo; BTN: 22+, A2s+" or Riverline Strategy Pack JSON.',
      spots: [],
      totalRules: 0,
    };
  }
  return { ok: true, spots, totalRules };
}

export function buildStarterSeedEvidence(input: {
  readonly profileId: StarterStrategyProfileId;
  readonly tableSize: StrategyTableSize;
  readonly stackDepthBb: StrategyStackDepthBb;
  readonly existingEvidence: readonly StrategyEvidenceEntry[];
  readonly overwriteExisting?: boolean;
  readonly nowIso?: string;
}): readonly StrategyEvidenceEntry[] {
  const profile =
    STARTER_STRATEGY_PROFILES.find((p) => p.id === input.profileId) ?? STARTER_STRATEGY_PROFILES[0]!;
  const nowIso = input.nowIso ?? new Date().toISOString();
  const existingKeys = new Set<string>();
  if (!input.overwriteExisting) {
    for (const ev of input.existingEvidence) {
      if (!ev.retracted && ev.source !== 'drill') {
        existingKeys.add(`${ev.contextKey}|${ev.handClass}`);
      }
    }
  }

  const positions = positionsForTableSize(input.tableSize);

  const entries: StrategyEvidenceEntry[] = [];
  let idx = 0;

  for (const pos of positions) {
    const cutoffs = profile.rfiCutoffsByPosition[pos];
    if (!cutoffs) continue;
    const ctx = createStrategyContext({
      tableSize: input.tableSize,
      stackDepthBb: input.stackDepthBb,
      decisionFamily: 'preflop_rfi',
      position: pos,
    });
    const contextKey = strategyContextKey(ctx);
    for (const spec of STRATEGY_FAMILIES) {
      const cutoff = cutoffs[spec.id];
      const family = getStrategyFamily(spec.id);
      for (let hIdx = 0; hIdx < family.hands.length; hIdx += 1) {
        const hc = family.hands[hIdx]!.handClass;
        if (existingKeys.has(`${contextKey}|${hc}`)) continue;
        const action: StrategyActionType = hIdx <= cutoff ? 'raise' : 'fold';
        idx += 1;
        entries.push({
          evidenceId: `seed-${profile.id}-${Date.now()}-${idx}`,
          occurredAt: nowIso,
          contextKey,
          handClass: hc,
          source: 'calibration',
          action,
        });
      }
    }
  }
  return entries;
}

export function buildEvidenceFromStrategyPack(input: {
  readonly spots: readonly StrategyPackSpotPayload[];
  readonly tableSize: StrategyTableSize;
  readonly stackDepthBb: StrategyStackDepthBb;
  readonly existingEvidence: readonly StrategyEvidenceEntry[];
  readonly overwriteExisting?: boolean;
  readonly nowIso?: string;
}): readonly StrategyEvidenceEntry[] {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const existingKeys = new Set<string>();
  if (!input.overwriteExisting) {
    for (const ev of input.existingEvidence) {
      if (!ev.retracted && ev.source !== 'drill') {
        existingKeys.add(`${ev.contextKey}|${ev.handClass}`);
      }
    }
  }

  const entries: StrategyEvidenceEntry[] = [];
  let seq = 0;
  for (const spot of input.spots) {
    // A pack made for a bigger table names seats and spots this one does not have.
    if (!isSpotMapCellPossible(input.tableSize, spot.rowId, spot.position)) continue;
    const ctx = createStrategyContext({
      tableSize: input.tableSize,
      stackDepthBb: input.stackDepthBb,
      decisionFamily: decisionFamilyForSpotRow(spot.rowId),
      position: spot.position,
      openerPosition: defaultOpenerForSpotRow(spot.rowId, input.tableSize),
    });
    const contextKey = strategyContextKey(ctx);
    const raiseSet = new Set(spot.raiseHands);
    const callSet = new Set(spot.callHands ?? []);

    for (const hc of PREFLOP_HAND_CLASSES) {
      if (existingKeys.has(`${contextKey}|${hc}`)) continue;
      if (raiseSet.has(hc)) {
        seq += 1;
        entries.push({
          evidenceId: `pack-${Date.now()}-${seq}`,
          occurredAt: nowIso,
          contextKey,
          handClass: hc,
          source: 'matrix',
          action: 'raise',
        });
      } else if (callSet.has(hc)) {
        seq += 1;
        entries.push({
          evidenceId: `pack-${Date.now()}-${seq}`,
          occurredAt: nowIso,
          contextKey,
          handClass: hc,
          source: 'matrix',
          action: 'call',
        });
      }
    }
  }
  return entries;
}

export function exportStrategyPackJson(input: {
  readonly name: string;
  readonly tableSize: StrategyTableSize;
  readonly stackDepthBb: StrategyStackDepthBb;
  readonly evidence: readonly StrategyEvidenceEntry[];
}): string {
  const latestBySpotHand = new Map<string, Map<string, StrategyActionType>>();
  for (const ev of input.evidence) {
    if (ev.retracted || ev.source === 'drill') continue;
    let handMap = latestBySpotHand.get(ev.contextKey);
    if (!handMap) {
      handMap = new Map();
      latestBySpotHand.set(ev.contextKey, handMap);
    }
    handMap.set(ev.handClass, ev.action);
  }

  const positions = positionsForTableSize(input.tableSize);
  const rowIds: readonly StrategySpotRowId[] = [
    'first_in',
    'facing_early_open',
    'facing_late_open',
    'facing_3bet',
  ];

  const spots: StrategyPackSpotPayload[] = [];
  for (const rowId of rowIds) {
    for (const position of positions) {
      const ctx = createStrategyContext({
        tableSize: input.tableSize,
        stackDepthBb: input.stackDepthBb,
        decisionFamily: decisionFamilyForSpotRow(rowId),
        position,
        openerPosition: defaultOpenerForSpotRow(rowId, input.tableSize),
      });
      const handMap = latestBySpotHand.get(strategyContextKey(ctx));
      if (!handMap || handMap.size === 0) continue;
      const raiseHands: string[] = [];
      const callHands: string[] = [];
      for (const [hc, action] of handMap.entries()) {
        if (action === 'raise' || action === 'all_in') raiseHands.push(hc);
        else if (action === 'call') callHands.push(hc);
      }
      if (raiseHands.length > 0 || callHands.length > 0) {
        spots.push({
          rowId,
          position,
          raiseHands,
          ...(callHands.length > 0 ? { callHands } : {}),
        });
      }
    }
  }

  const doc: StrategyPackDocument = {
    schemaVersion: 1,
    kind: 'riverline-strategy-pack',
    name: input.name,
    tableSize: input.tableSize,
    stackDepthBb: input.stackDepthBb,
    spots,
  };
  return JSON.stringify(doc, null, 2);
}
