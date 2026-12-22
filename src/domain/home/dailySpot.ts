import type { SolvedNodeInspection } from '../../engine-api';
import { buildNodeQuizHands, type SolverQuizActionOption } from '../solver/solverQuizStore';
import {
  PLAYABLE_TABLE_SCENARIOS,
  solveScenarioInspection,
  type PlayableTableScenario,
} from '../training/playableSolverTableStore';

export interface DailySpotOption extends SolverQuizActionOption {
  /** Chips this action puts in, in big blinds. Null for a check. */
  readonly amountBb: number | null;
}

export interface DailySpotRangeShare {
  readonly label: string;
  readonly kind: SolverQuizActionOption['kind'];
  /** Share of the whole range that takes this action, 0..1. */
  readonly share: number;
}

export interface DailySpot {
  readonly scenario: PlayableTableScenario;
  readonly cards: readonly [string, string];
  readonly options: readonly DailySpotOption[];
  readonly rangeMix: readonly DailySpotRangeShare[];
}

/** Chip-EV river spots only: tournament pressure is not part of this solve. */
const SCENARIOS = PLAYABLE_TABLE_SCENARIOS.filter((s) => s.format === 'cash');
const inspections = new Map<string, SolvedNodeInspection>();

function inspectionFor(scenario: PlayableTableScenario): SolvedNodeInspection {
  let found = inspections.get(scenario.id);
  if (!found) {
    found = solveScenarioInspection(scenario, 'gto');
    inspections.set(scenario.id, found);
  }
  return found;
}

/** The same `day` always gives the same spot; consecutive numbers change board, then hand. */
export function buildDailySpot(day: number): DailySpot {
  const scenario = SCENARIOS[day % SCENARIOS.length]!;
  const inspection = inspectionFor(scenario);
  const hands = buildNodeQuizHands({
    inspection,
    board: scenario.board,
    potBb: scenario.potBb,
    stackBb: scenario.stackBb,
    lineSummary: scenario.id,
    seed: 1,
  });
  const hand = hands[Math.floor(day / SCENARIOS.length) % hands.length]!;

  const combos = Object.values(inspection.combosByHandClass).flat();
  const total = combos.reduce((sum, c) => sum + c.weight, 0);

  return {
    scenario,
    cards: hand.cards,
    options: hand.options.map((option) => ({
      ...option,
      amountBb: inspection.actions.find((a) => a.label === option.label)?.amountBb ?? null,
    })),
    rangeMix: inspection.actions.map((action) => ({
      label: action.label,
      kind: action.kind,
      share: combos.reduce((sum, c) => sum + c.weight * (c.actionFrequencies[action.label] ?? 0), 0) / total,
    })),
  };
}
