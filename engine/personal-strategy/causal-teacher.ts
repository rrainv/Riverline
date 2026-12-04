import { deepFreeze } from '../freeze';
import type { PreflopPoolStyle } from './preflop-pack';
import { lookupBbaPushFoldRow, lookupBbaReshoveRow, lookupTourneyPoolEqrRow } from './tournament-tables';

export interface CausalWhyShiftInput {
  readonly position: string;
  readonly stackBb: number;
  readonly poolStyle: PreflopPoolStyle;
  readonly comparePoolStyle?: PreflopPoolStyle;
  readonly bubbleFactor?: number;
  readonly playersInPot?: number;
}

export interface CausalShiftBullet {
  readonly id: string;
  readonly factor: 'pool' | 'stack' | 'position' | 'icm' | 'multiway';
  readonly headline: string;
  readonly detail: string;
}

export interface CausalWhyShiftReport {
  readonly tier: 'verified' | 'estimated';
  readonly summary: string;
  readonly openDeltaPct: number | null;
  readonly defendDeltaPct: number | null;
  readonly bullets: readonly CausalShiftBullet[];
}

/**
 * Deterministic causal explanation engine (no runtime LLM, B7/AMD-3 compliant).
 * Compares solved/anchored engine tables across pool, stack gear, position, multiway count, and ICM bubble factor.
 */
export function computeCausalWhyShift(input: CausalWhyShiftInput): CausalWhyShiftReport {
  const bullets: CausalShiftBullet[] = [];
  const stackBb = Math.max(3, input.stackBb);
  const pool = input.poolStyle;
  const basePool = input.comparePoolStyle ?? 'standard';
  const playersInPot = Math.max(2, Math.round(input.playersInPot ?? 2));
  const bubbleFactor = Math.max(1, input.bubbleFactor ?? 1);

  let openDeltaPct: number | null = null;
  let defendDeltaPct: number | null = null;

  // 1. Pool shift comparison from solved nodal-locked EQR tables
  const stdRow = lookupTourneyPoolEqrRow(stackBb, basePool);
  const curRow = lookupTourneyPoolEqrRow(stackBb, pool);
  if (pool !== basePool) {
    openDeltaPct = Math.round((curRow.btnOpenPct - stdRow.btnOpenPct) * 10) / 10;
    defendDeltaPct = Math.round((curRow.bbDefendPct - stdRow.bbDefendPct) * 10) / 10;
    if (pool === 'loose_calling') {
      bullets.push({
        id: 'pool-loose-calling',
        factor: 'pool',
        headline: `Loose-calling pool shifts BTN open ${openDeltaPct >= 0 ? '+' : ''}${openDeltaPct}%`,
        detail: `Defenders call ${curRow.bbDefendPct}% (vs ${stdRow.bbDefendPct}% standard) and 3-bet ${curRow.bbThreeBetPct}%. Fold equity drops, so pure bluffs lose value while high-card pairs and broadways gain thin value.`,
      });
    } else if (pool === 'tight_passive') {
      bullets.push({
        id: 'pool-tight-passive',
        factor: 'pool',
        headline: `Tight-passive pool shifts BTN open +${Math.abs(openDeltaPct)}%`,
        detail: `Defenders fold ${Math.round((100 - curRow.bbDefendPct) * 10) / 10}% against steals. Attacking blinds and big-blind antes prints immediate fold equity with suited connectors and Ace-x.`,
      });
    }
  } else {
    bullets.push({
      id: 'pool-standard',
      factor: 'pool',
      headline: `Standard equilibrium anchor (${curRow.btnOpenPct}% BTN open / ${curRow.bbDefendPct}% BB defend)`,
      detail: 'Balanced defense frequency forces you to pair value bets with high-equity draws rather than pure air or one-pair traps.',
    });
  }

  // 2. Stack gear mechanics
  if (stackBb <= 12.5) {
    const pf = lookupBbaPushFoldRow(input.position === 'SB' ? 'SB' : 'BTN', stackBb);
    bullets.push({
      id: 'stack-push-fold',
      factor: 'stack',
      headline: `Push/Fold gear (${Math.round(stackBb)} BB): ${pf.jamPct}% jam in 2.5 BB ante pot`,
      detail: 'Below 12 BB, min-raising risks committing 20%+ of your stack without fold equity. Open-jamming denies villain postflop equity realization.',
    });
  } else if (stackBb <= 25.5) {
    const rs = lookupBbaReshoveRow(stackBb);
    bullets.push({
      id: 'stack-bridge',
      factor: 'stack',
      headline: `Bridge / Reshove gear (${Math.round(stackBb)} BB): ${rs.bbReshovePct}% BB reshove vs BTN`,
      detail: 'Between 13 and 25 BB, openers face painful 3-bet jams. Trim speculative small pairs from early seats and prioritize blocker reshoves (Axs, KJo, 77+).',
    });
  } else if (stackBb < 40) {
    bullets.push({
      id: 'stack-middle',
      factor: 'stack',
      headline: `Middle gear (${Math.round(stackBb)} BB): SPR compresses on turn`,
      detail: 'Top pair good kicker is comfortable playing for stacks on low-SPR textures, while reverse-implied-odds offsuit broadways shrink.',
    });
  } else {
    bullets.push({
      id: 'stack-deep',
      factor: 'stack',
      headline: `Deep gear (${Math.round(stackBb)} BB): Nut potential and position dominate`,
      detail: 'At 40+ BB, suited aces, suited connectors, and position gain playability because you can realize full 3-street value with nutted hands.',
    });
  }

  // 3. Multiway factor
  if (playersInPot >= 3) {
    bullets.push({
      id: 'multiway-tax',
      factor: 'multiway',
      headline: `${playersInPot}-way pot reduces fold equity sharply`,
      detail: 'Defense burden is shared across opponents. Drop pure air c-bets, size for value with two pair+, and protect equity with strong draws.',
    });
  }

  // 4. ICM bubble pressure
  if (bubbleFactor > 1.15) {
    const icmReq = Math.round((bubbleFactor / (bubbleFactor + 1)) * 1000) / 10;
    const premium = Math.round((icmReq - 50) * 10) / 10;
    bullets.push({
      id: 'icm-bubble',
      factor: 'icm',
      headline: `ICM Bubble Factor ${bubbleFactor.toFixed(2)}x adds +${Math.max(0, premium)}% risk premium`,
      detail: `Chips lost hurt tournament $EV more than equal chips won. Calling an all-in requires ~${icmReq}% equity on an even chip flip instead of 50%.`,
    });
  }

  const tier: 'verified' | 'estimated' = stackBb <= 25.5 && pool === 'standard' ? 'verified' : 'estimated';
  const summary = bullets[0]?.headline ?? 'Review stack depth, position, and opponent pool.';

  return deepFreeze({
    tier,
    summary,
    openDeltaPct,
    defendDeltaPct,
    bullets,
  });
}
