import { preflopRangeByClass, type ParsedSpotIntent } from '../../engine-api';
import { loc } from '../../i18n';
import { assumedRangeText } from '../review/assumedRange';
import { formatRangeText } from '../shorthand';
import type { ExternalSolverSpotInput } from './solverStore';

const SEATS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const;
const OPEN_BB = 2.5;
const BLINDS: Record<string, number> = { SB: 0.5, BB: 1 };

/**
 * A typed spot ("BTN vs BB on Ks7d2c") as a solver spot. The typed words say who is in the hand and
 * not how it was played, so it is taken as a single raised pot: the first of the two to act before the
 * flop raises to 2.5 bb and the other calls. Without two seats it is BTN against BB. The solver shows
 * the spot for confirmation first, with the seats and line named.
 */
export function solverSpotFromQuery(
  intent: Extract<ParsedSpotIntent, { kind: 'solver_spot' }>,
): ExternalSolverSpotInput {
  const typed = intent.ipPos && intent.oopPos && intent.ipPos !== intent.oopPos;
  const oop = typed ? intent.oopPos! : 'BB';
  const ip = typed ? intent.ipPos! : 'BTN';
  const seat = (p: string) => SEATS.indexOf(p as (typeof SEATS)[number]);
  const opener = seat(oop) < seat(ip) ? oop : ip;
  const caller = opener === oop ? ip : oop;
  const stackBb = intent.stackBb && intent.stackBb >= 1 ? intent.stackBb : 100 - OPEN_BB;

  const actions = SEATS.map((positionLabel) =>
    positionLabel === opener
      ? { positionLabel, type: 'raise' as const, amountToMilliBb: OPEN_BB * 1000 }
      : { positionLabel, type: positionLabel === caller ? ('call' as const) : ('fold' as const) },
  );
  const rangeOf = (positionLabel: string) => {
    const table = preflopRangeByClass({ actions, seatCount: 6, stackBb: stackBb + OPEN_BB, positionLabel });
    return (table && formatRangeText(table)) || assumedRangeText('standard');
  };
  const deadBlinds = ['SB', 'BB'].reduce((sum, p) => sum + (p === oop || p === ip ? 0 : BLINDS[p]!), 0);

  return {
    sourceRoomLabel: `${ip} vs ${oop}`,
    board: intent.board.slice(0, 5),
    oopRangeText: rangeOf(oop),
    ipRangeText: rangeOf(ip),
    potBb: intent.potBb && intent.potBb >= 1 ? intent.potBb : 2 * OPEN_BB + deadBlinds,
    effectiveStackBb: stackBb,
    summaryLine: loc(
      `Assumed: ${opener} raises to 2.5 bb, ${caller} calls`,
      `Допущение: ${opener} рейз до 2.5 bb, ${caller} колл`,
      `הנחה: ${opener} מעלה ל-2.5 bb, ${caller} משווה`,
    ),
  };
}

