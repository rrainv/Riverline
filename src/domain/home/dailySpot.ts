import type { SolvedNodeInspection } from '../../engine-api';
import { buildNodeQuizHands, type SolverQuizActionOption } from '../solver/solverQuizStore';
import {
  PLAYABLE_TABLE_SCENARIOS,
  solveScenarioInspection,
  type RiverScenarioSpot,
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
  readonly scenario: RiverScenarioSpot;
  readonly cards: readonly [string, string];
  readonly options: readonly DailySpotOption[];
  readonly rangeMix: readonly DailySpotRangeShare[];
}

/**
 * Boards only the Daily spot uses, so the puzzle does not repeat every few days.
 * The ranges are authored for the puzzle and are shown beside it.
 */
const DAILY_ONLY: readonly RiverScenarioSpot[] = [
  {
    id: 'daily_low_straight',
    board: ['8h', '7d', '5c', 'Kc', '2s'],
    oopClasses: ['AA', 'KQs', '87s', '99', 'A5s', '64s'],
    ipClasses: ['AKo', 'KJs', 'TT', '55', '76s', 'QJs'],
    potBb: 12,
    stackBb: 30,
  },
  {
    id: 'daily_broadway',
    board: ['Ac', 'Kd', 'Js', '6h', '3c'],
    oopClasses: ['AQo', 'KQs', 'QTs', 'JJ', 'A6s', 'T9s'],
    ipClasses: ['AKo', 'AA', 'KJs', 'QQ', 'ATo', '98s'],
    potBb: 16,
    stackBb: 34,
  },
  {
    id: 'daily_flush_river',
    board: ['Qh', '9h', '4c', '2d', '7h'],
    oopClasses: ['AhJh', 'KK', 'Q9s', 'AQo', 'JTs', '88'],
    ipClasses: ['KhTh', 'AA', 'QJs', '99', 'KQo', '65s'],
    potBb: 14,
    stackBb: 32,
  },
  {
    id: 'daily_paired_low',
    board: ['5s', '5d', 'Th', 'Qc', '3d'],
    oopClasses: ['AA', 'QTs', 'A5s', '77', 'KJs', '98s'],
    ipClasses: ['AQo', 'TT', '65s', 'JJ', 'KQs', 'A3s'],
    potBb: 11,
    stackBb: 28,
  },
  {
    id: 'daily_ace_dry',
    board: ['Ad', '8c', '3s', '2h', '9c'],
    oopClasses: ['AKo', 'A9s', '88', 'KQs', 'T9s', '54s'],
    ipClasses: ['AQo', 'AA', '33', 'KK', 'JTs', 'A8s'],
    potBb: 13,
    stackBb: 33,
  },
  {
    id: 'daily_connected',
    board: ['Jh', 'Ts', '9d', '4c', '4h'],
    oopClasses: ['QQ', 'KQs', 'JTs', 'AA', 'T8s', 'A4s'],
    ipClasses: ['QJs', '99', 'AJo', 'KK', '87s', 'KTs'],
    potBb: 15,
    stackBb: 30,
  },
  {
    id: 'daily_king_turn',
    board: ['7s', '6s', '2c', 'Kh', 'Jd'],
    oopClasses: ['AA', 'KQo', '76s', 'JJ', 'A5s', '98s'],
    ipClasses: ['AKo', 'KJs', '22', 'TT', 'AQo', 'T9s'],
    potBb: 14,
    stackBb: 36,
  },
  {
    id: 'daily_trips_board',
    board: ['9s', '9h', '9c', 'Ks', '4d'],
    oopClasses: ['AA', 'KQs', 'QQ', 'AJo', '88', 'JTs'],
    ipClasses: ['AKo', 'KJs', 'TT', 'A9s', '77', 'QJs'],
    potBb: 10,
    stackBb: 25,
  },
  {
    id: 'daily_four_liner',
    board: ['Tc', '8d', '7h', '6s', '2c'],
    oopClasses: ['99', 'AA', 'JTs', 'A9s', 'KQs', 'T9s'],
    ipClasses: ['J9s', '88', 'AKo', 'QQ', '76s', 'ATs'],
    potBb: 12,
    stackBb: 30,
  },
];

/** Chip-EV river spots only: tournament pressure is not part of this solve. */
const SCENARIOS: readonly RiverScenarioSpot[] = [
  ...PLAYABLE_TABLE_SCENARIOS.filter((s) => s.format === 'cash'),
  ...DAILY_ONLY,
];
const inspections = new Map<string, SolvedNodeInspection>();

function inspectionFor(scenario: RiverScenarioSpot): SolvedNodeInspection {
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
