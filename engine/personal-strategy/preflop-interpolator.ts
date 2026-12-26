import { deepFreeze } from '../freeze';
import { PREFLOP_HAND_CLASSES } from '../hand-class';
import { classCombos } from '../multiway/opponents';
import { PREFLOP_EQUITY_VS_RANDOM } from '../multiway/preflop-order';
import { POSITIONS_BY_TABLE_SIZE } from '../positions';
import {
  buildPreflopAnchorRow,
  PREFLOP_ANCHOR_STACKS,
  type PreflopAnchorStackBb,
  type PreflopHandActionMix,
  type PreflopPoolStyle,
  type PreflopSpotClass,
  preflopHandStrength,
} from './preflop-pack';
import { LADDER_CALL_MARK, lookupPreflopLadder, type PreflopLadderFormat, type PreflopLadderKind } from './preflop-ladder';
import { lookupPushFoldRow } from './pushfold-table';

export interface MultidimensionalPreflopQuery {
  readonly tableSize: number;
  readonly stackDepthBb: number;
  readonly spotClass: PreflopSpotClass;
  readonly position: string;
  readonly openerPosition?: string | null;
  readonly openSizeBb?: number | null;
  readonly threeBetSizeBb?: number | null;
  readonly limpersCount?: number;
  readonly poolStyle?: PreflopPoolStyle;
  /** `cash_norake` unless stated, matching the app's rake-free table presets. */
  readonly format?: PreflopLadderFormat;
  /**
   * Positions of every raiser so far, in order (none for first in). Needed to find a solved
   * 3-bet or 4-bet spot; for a plain open it defaults to the opener.
   */
  readonly raisers?: readonly string[];
  /** Raisers and callers of the raise in order, callers marked with `*`. Without it nobody called. */
  readonly line?: readonly string[];
  /** Skip the solved trees and answer from the formula anchors. For measuring the formulas only. */
  readonly disableLadder?: boolean;
}

export interface MultidimensionalPreflopResult {
  readonly available: boolean;
  readonly tier: 'estimated';
  readonly qualifier: string;
  readonly derivation: 'authored' | 'interpolated' | 'mapped' | 'clamped' | 'push_fold' | 'solved' | 'price_adjusted';
  /** Where the numbers come from: a solved tree, the exact short-stack table or the formula anchors. */
  readonly source: 'ladder' | 'push_fold' | 'formula';
  /** The solved spot used is one where the last raise was all in, at this depth or close to it. */
  readonly answersAllIn?: boolean;
  /** Callers in `line` were part of the solved spot, not left out. */
  readonly countsCallers?: boolean;
  readonly playersBehind: number;
  readonly poolStyle: PreflopPoolStyle;
  readonly frequencies: Readonly<Record<string, PreflopHandActionMix>>;
  readonly closeCallHandClasses: readonly string[];
}

export function resolvePlayersBehindForTable(tableSizeRaw: number, position: string): {
  readonly playersBehind: number;
  readonly mappedTableSize: boolean;
} {
  const tableSize = Math.max(2, Math.min(10, Math.round(tableSizeRaw)));
  const seats = POSITIONS_BY_TABLE_SIZE[tableSize]!;
  // Heads-up the button is also the small blind.
  const index = seats.indexOf(tableSize === 2 && position === 'SB' ? 'BTN' : position);
  return {
    playersBehind: index >= 0 ? seats.length - 1 - index : Math.floor(tableSize / 2),
    // The formula anchors were written for these three tables.
    mappedTableSize: tableSize !== 2 && tableSize !== 6 && tableSize !== 9,
  };
}

function normalizeMix(raise: number, call: number, fold: number): PreflopHandActionMix {
  const r = Math.max(0, raise);
  const c = Math.max(0, call);
  const f = Math.max(0, fold);
  const sum = r + c + f;
  if (sum <= 0) return { raise: 0, call: 0, fold: 1 };
  const nr = Math.round((r / sum) * 1000) / 1000;
  const nc = Math.round((c / sum) * 1000) / 1000;
  const nf = Math.max(0, Math.round((1 - nr - nc) * 1000) / 1000);
  return { raise: nr, call: nc, fold: nf };
}

const LADDER_KIND: Partial<Record<PreflopSpotClass, PreflopLadderKind>> = {
  preflop_rfi: 'rfi',
  preflop_facing_open: 'facing_open',
  preflop_facing_3bet: 'facing_3bet',
  preflop_facing_4bet: 'facing_4bet',
};

/** A raise of most of the stack is played as all in. */
function isAllInSize(sizeBb: number | null | undefined, stackBb: number): boolean {
  return sizeBb != null && sizeBb >= 0.8 * stackBb;
}

/** The ladder names the heads-up button as the small blind. */
function ladderPosition(tableSize: number, position: string): string {
  return tableSize === 2 && position === 'BTN' ? 'SB' : position;
}

/** Open sizes within this of the tree's own size use the tree as it is. */
const OPEN_SIZE_TOLERANCE_BB = 0.25;

/**
 * The solved trees have one open size each. For a different one the continuing share is scaled by
 * price (minimum defence, as the formula anchors do): a bigger open drops the weakest calls first and a
 * smaller one adds the strongest folds as calls. Re-raises are left as solved. A heuristic, and said so.
 */
function adjustForOpenSize(
  frequencies: Record<string, PreflopHandActionMix>,
  openBb: number,
  solvedOpenBb: number,
  callers: number,
): void {
  const hands = [...PREFLOP_HAND_CLASSES].sort(
    (a, b) => PREFLOP_EQUITY_VS_RANDOM[b]! - PREFLOP_EQUITY_VS_RANDOM[a]!,
  );
  const total = hands.reduce((sum, hc) => sum + classCombos(hc), 0);
  const continuing = hands.reduce(
    (sum, hc) => sum + classCombos(hc) * (frequencies[hc]!.raise + frequencies[hc]!.call),
    0,
  );
  const target = Math.min(total, (continuing * (1.5 + (1 + callers) * solvedOpenBb)) / (1.5 + (1 + callers) * openBb));
  let missing = target - continuing;
  for (const hc of missing < 0 ? [...hands].reverse() : hands) {
    if (Math.abs(missing) < 1e-9) break;
    const m = frequencies[hc]!;
    // A bigger open never turns a slow-played aces or kings, or a hand that mostly re-raises, into folds:
    // its flat calls are the other half of a raising hand, and re-raises are left as solved.
    if (missing < 0 && (hc === 'AA' || hc === 'KK' || m.raise >= m.call)) continue;
    const combos = classCombos(hc);
    const moved =
      missing < 0 ? -Math.min(m.call, -missing / combos) : Math.min(m.fold, missing / combos);
    frequencies[hc] = normalizeMix(m.raise, m.call + moved, m.fold - moved);
    missing -= moved * combos;
  }
}

function ladderResult(
  query: MultidimensionalPreflopQuery,
  playersBehind: number,
  poolStyle: PreflopPoolStyle,
): MultidimensionalPreflopResult | null {
  const kind = LADDER_KIND[query.spotClass];
  if (!kind || (query.limpersCount ?? 0) > 0) return null;
  const asked = Math.round(query.tableSize);
  // No tree is solved for seven. Eight without its first seat leaves the same players behind everyone.
  const tableSize = asked === 7 ? 8 : asked;
  const seat = (name: string) => (asked === 7 ? name.replace(/^UTG(?![+])/, 'UTG+1') : name);
  const raisers = query.raisers ?? (kind === 'facing_open' && query.openerPosition ? [query.openerPosition] : kind === 'rfi' ? [] : null);
  if (!raisers) return null;
  const line = query.line ?? raisers;
  const callers = line.filter((x) => x.endsWith(LADDER_CALL_MARK)).length;
  const ask = (spot: readonly string[]) => lookupPreflopLadder({
    tableSize,
    format: query.format ?? 'cash_norake',
    stackBb: query.stackDepthBb,
    kind,
    position: ladderPosition(tableSize, seat(query.position)),
    raisers: raisers.map((r) => ladderPosition(tableSize, seat(r))),
    line: spot.map((r) => ladderPosition(tableSize, seat(r))),
    lastRaiseAllIn: isAllInSize(
      kind === 'facing_open' ? query.openSizeBb : kind === 'facing_3bet' ? query.threeBetSizeBb : null,
      query.stackDepthBb,
    ),
  });
  // More callers than a solved spot holds: the same spot without them, and the answer says so.
  const withCallers = callers > 0 ? ask(line) : null;
  const hit = withCallers ?? ask(raisers);
  if (!hit) return null;
  const poolFoldShift = poolStyle === 'loose_calling' ? -0.05 : poolStyle === 'tight_passive' ? 0.05 : 0;
  const frequencies: Record<string, PreflopHandActionMix> = {};
  const closeCallHandClasses: string[] = [];
  for (const hc of PREFLOP_HAND_CLASSES) {
    const m = hit.frequencies[hc]!;
    let { raise, call, fold } = m;
    if (poolFoldShift !== 0 && fold > 0 && fold < 1) {
      call = Math.max(0, call - poolFoldShift);
      fold = Math.max(0, fold + poolFoldShift);
    }
    const mix = normalizeMix(raise, call, fold);
    frequencies[hc] = mix;
    if (Math.max(mix.raise, mix.call, mix.fold) < 0.7) closeCallHandClasses.push(hc);
  }
  const solvedOpenBb = hit.openBb;
  const openBb = query.openSizeBb ?? solvedOpenBb;
  const priceAdjusted = kind === 'facing_open' && !hit.allIn && Math.abs(openBb - solvedOpenBb) > OPEN_SIZE_TOLERANCE_BB;
  if (priceAdjusted) {
    adjustForOpenSize(frequencies, openBb, solvedOpenBb, withCallers ? callers : 0);
    closeCallHandClasses.length = 0;
    for (const hc of PREFLOP_HAND_CLASSES) {
      const m = frequencies[hc]!;
      if (Math.max(m.raise, m.call, m.fold) < 0.7) closeCallHandClasses.push(hc);
    }
  }
  const who = asked === tableSize ? `${tableSize}-handed` : `${tableSize}-handed for ${asked} players`;
  const qualifier =
    hit.derivation === 'solved'
      ? `Estimated · solved tree, ${who}, ${hit.lowStackBb} bb`
      : hit.derivation === 'interpolated'
        ? `Estimated · between solved trees, ${who}, ${hit.lowStackBb} and ${hit.highStackBb} bb`
        : `Estimated · nearest solved tree, ${who}, ${hit.lowStackBb} bb`;
  return deepFreeze({
    available: true,
    tier: 'estimated',
    qualifier: priceAdjusted ? `${qualifier}, adjusted for a ${openBb} bb open (tree ${solvedOpenBb} bb)` : qualifier,
    derivation: priceAdjusted ? 'price_adjusted' : asked === tableSize ? hit.derivation : 'mapped',
    source: 'ladder',
    answersAllIn: hit.allIn && query.stackDepthBb <= hit.highStackBb * 1.1,
    countsCallers: withCallers !== null,
    playersBehind,
    poolStyle,
    frequencies,
    closeCallHandClasses,
  });
}

/**
 * No tree is solved against limpers (a solved game almost never limps). This is built on the solved first-in
 * range of the same seat, so position, table size and stack count: raise the best part of what that seat
 * would open, less of it with each limper and less out of position, and call along with the rest of it plus
 * the hands that play well cheaply. A rule of thumb, and said so.
 */
function facingLimp(
  query: MultidimensionalPreflopQuery,
  playersBehind: number,
  poolStyle: PreflopPoolStyle,
): MultidimensionalPreflopResult | null {
  const first = ladderResult(
    { ...query, spotClass: 'preflop_rfi', limpersCount: 0, openSizeBb: undefined, raisers: [], line: [] },
    playersBehind,
    poolStyle,
  );
  if (!first) return null;
  const limpers = Math.max(1, Math.min(4, query.limpersCount ?? 1));
  const smallBlind = query.position === 'SB';
  const combos = (hc: string) => (hc.length === 2 ? 6 : hc.endsWith('s') ? 4 : 12);
  const opens = (hc: string) => first.frequencies[hc]!.raise;
  let openCombos = 0;
  for (const hc of PREFLOP_HAND_CLASSES) openCombos += combos(hc) * opens(hc);
  let toRaise = openCombos * [0.75, 0.6, 0.5, 0.45][limpers - 1]! * (smallBlind ? 0.6 : 1);
  const raised: Record<string, number> = {};
  const best = [...PREFLOP_HAND_CLASSES].sort(
    (a, b) => opens(b) - opens(a) || preflopHandStrength(b) - preflopHandStrength(a),
  );
  for (const hc of best) {
    const want = combos(hc) * opens(hc);
    const share = want > 0 ? Math.max(0, Math.min(1, toRaise / want)) : 0;
    raised[hc] = opens(hc) * share;
    toRaise -= want * share;
  }
  const frequencies: Record<string, PreflopHandActionMix> = {};
  const closeCallHandClasses: string[] = [];
  for (const hc of PREFLOP_HAND_CLASSES) {
    const pair = hc.length === 2;
    const suited = hc.endsWith('s');
    const hi = LIMP_RANKS.indexOf(hc[0]!);
    const lo = LIMP_RANKS.indexOf(hc[1]!);
    // Sets, flushes and straights pay well in an unraised pot; more so late and behind more limpers.
    const late = playersBehind <= 3;
    const connected = !pair && hi - lo <= (suited ? 2 : 1) && lo >= (suited ? 2 : 6);
    const cheap =
      pair ||
      (suited && (hi === 12 || connected || (smallBlind && lo >= 2))) ||
      (suited && (late || limpers > 1) && lo >= 4 && hi - lo <= 3) ||
      (!suited && (late || smallBlind) && connected);
    const raise = raised[hc]!;
    const call = Math.max(cheap ? 1 - raise : 0, opens(hc) - raise);
    const mix = normalizeMix(raise, call, Math.max(0, 1 - raise - call));
    frequencies[hc] = mix;
    if (Math.max(mix.raise, mix.call, mix.fold) < 0.7) closeCallHandClasses.push(hc);
  }
  return deepFreeze({
    ...first,
    qualifier: 'Estimated · rule of thumb built on the solved first-in range',
    derivation: 'mapped',
    frequencies,
    closeCallHandClasses,
  });
}

const LIMP_RANKS = '23456789TJQKA';

export function queryMultidimensionalPreflop(
  query: MultidimensionalPreflopQuery,
): MultidimensionalPreflopResult {
  const poolStyle: PreflopPoolStyle = query.poolStyle ?? 'standard';
  const { playersBehind, mappedTableSize } = resolvePlayersBehindForTable(
    query.tableSize,
    query.position,
  );
  const openerBehind = query.openerPosition
    ? resolvePlayersBehindForTable(query.tableSize, query.openerPosition).playersBehind
    : Math.min(9, playersBehind + 2);

  // Solved trees first (heads-up at 15 bb and below stays with the exact push/fold table).
  if (!query.disableLadder && !(Math.round(query.tableSize) === 2 && query.stackDepthBb <= 15)) {
    const solved = ladderResult(query, playersBehind, poolStyle);
    if (solved) return solved;
  }
  if (!query.disableLadder && query.spotClass === 'preflop_facing_limp' && query.stackDepthBb > 15) {
    const limp = facingLimp(query, playersBehind, poolStyle);
    if (limp) return limp;
  }
  // The formulas only know the opener's side of a 3-bet: nobody else gets an answer from them.
  const opener = query.raisers?.[0];
  const coldThreeBet = query.spotClass === 'preflop_facing_3bet' && opener !== undefined && opener !== query.position;
  // Nothing here models the big blind option: every other table counts not playing as a fold, and here
  // not playing is a free check.
  if (coldThreeBet || query.spotClass === 'preflop_bb_option') {
    return deepFreeze({
      available: false,
      tier: 'estimated',
      qualifier: 'Estimated · no solved tree for this spot',
      derivation: 'authored',
      source: 'formula',
      playersBehind,
      poolStyle,
      frequencies: {},
      closeCallHandClasses: [],
    });
  }

  // Short-stack Push/Fold regime (<= 15 bb)
  if (query.stackDepthBb <= 15) {
    const pf = lookupPushFoldRow(query.stackDepthBb);
    const isBb = query.position === 'BB';
    const freqMap = isBb ? pf.bbCallFreqByClass : pf.sbJamFreqByClass;
    const freqs: Record<string, PreflopHandActionMix> = {};
    const closeCalls: string[] = [];
    for (let i = 0; i < PREFLOP_HAND_CLASSES.length; i += 1) {
      const hc = PREFLOP_HAND_CLASSES[i]!;
      const p = Math.max(0, Math.min(1, freqMap[hc] ?? 0));
      const mix = isBb
        ? normalizeMix(0, p, 1 - p)
        : normalizeMix(p, 0, 1 - p);
      freqs[hc] = mix;
      if (p >= 0.15 && p <= 0.85) closeCalls.push(hc);
    }
    const qualifier =
      Math.round(query.tableSize) === 2
        ? `Exact HU Nash 169x169 (${pf.stackBb} bb, expl ${pf.exploitabilityBb.toFixed(4)} bb)`
        : `Estimated · HU push/fold reference (${pf.stackBb} bb)`;
    return deepFreeze({
      available: true,
      tier: 'estimated',
      qualifier,
      derivation: 'push_fold',
      source: 'push_fold',
      playersBehind,
      poolStyle,
      frequencies: freqs,
      closeCallHandClasses: closeCalls,
    });
  }

  // Bracket stack depth on [30, 60, 100, 200]
  const clampedStack = Math.max(30, Math.min(200, query.stackDepthBb));
  const isClamped = query.stackDepthBb < 30 || query.stackDepthBb > 200;
  let lowAnchor: PreflopAnchorStackBb = 30;
  let highAnchor: PreflopAnchorStackBb = 30;
  for (let i = 0; i < PREFLOP_ANCHOR_STACKS.length - 1; i += 1) {
    const a = PREFLOP_ANCHOR_STACKS[i]!;
    const b = PREFLOP_ANCHOR_STACKS[i + 1]!;
    if (clampedStack >= a && clampedStack <= b) {
      lowAnchor = a;
      highAnchor = b;
      break;
    }
  }

  const exactAnchor = PREFLOP_ANCHOR_STACKS.includes(clampedStack as PreflopAnchorStackBb);
  const lowRow = buildPreflopAnchorRow({
    playersBehind,
    stackBb: lowAnchor,
    spotClass: query.spotClass,
    openerPlayersBehind: openerBehind,
    limpersCount: query.limpersCount,
  });
  const highRow =
    lowAnchor === highAnchor
      ? lowRow
      : buildPreflopAnchorRow({
          playersBehind,
          stackBb: highAnchor,
          spotClass: query.spotClass,
          openerPlayersBehind: openerBehind,
          limpersCount: query.limpersCount,
        });

  const tStack =
    lowAnchor === highAnchor
      ? 0
      : (Math.log(clampedStack) - Math.log(lowAnchor)) /
        (Math.log(highAnchor) - Math.log(lowAnchor));

  // Pot-odds / MDF sizing shift relative to 2.5 bb open anchor
  const openSize = query.openSizeBb ?? 2.5;
  const mdfAnchor = 1.5 / (1.5 + 2.5);
  const mdfTarget = 1.5 / (1.5 + Math.max(1.5, openSize));
  const sizingShift = query.spotClass === 'preflop_facing_open' ? mdfTarget - mdfAnchor : 0;

  // Future-ready pool-style adjustment hook (Tweak #2)
  const poolFoldShift =
    poolStyle === 'loose_calling' ? -0.05 : poolStyle === 'tight_passive' ? 0.05 : 0;

  const frequencies: Record<string, PreflopHandActionMix> = {};
  const closeCallHandClasses: string[] = [];

  for (const hc of PREFLOP_HAND_CLASSES) {
    const a = lowRow[hc]!;
    const b = highRow[hc]!;
    let raise = a.raise + tStack * (b.raise - a.raise);
    let call = a.call + tStack * (b.call - a.call);
    let fold = a.fold + tStack * (b.fold - a.fold);

    if (sizingShift !== 0 && fold > 0 && fold < 1) {
      call = Math.max(0, call + sizingShift * 0.8);
      fold = Math.max(0, fold - sizingShift * 0.8);
    }
    if (poolFoldShift !== 0 && fold > 0 && fold < 1) {
      call = Math.max(0, call - poolFoldShift);
      fold = Math.max(0, fold + poolFoldShift);
    }

    const mix = normalizeMix(raise, call, fold);
    frequencies[hc] = mix;
    if (Math.max(mix.raise, mix.call, mix.fold) < 0.7) {
      closeCallHandClasses.push(hc);
    }
  }

  const derivation: MultidimensionalPreflopResult['derivation'] = isClamped
    ? 'clamped'
    : !exactAnchor
      ? 'interpolated'
      : mappedTableSize
        ? 'mapped'
        : 'authored';

  const qualifier = isClamped
    ? `Estimated · clamped to ${clampedStack} bb anchor`
    : !exactAnchor
      ? `Estimated · interpolated ${lowAnchor}-${highAnchor} bb`
      : mappedTableSize
        ? `Estimated · mapped (${playersBehind} seats behind)`
        : 'Estimated · anchor reference';

  return deepFreeze({
    available: true,
    tier: 'estimated',
    qualifier,
    derivation,
    source: 'formula',
    playersBehind,
    poolStyle,
    frequencies,
    closeCallHandClasses,
  });
}
