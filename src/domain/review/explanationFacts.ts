import type {
  BaselineActionFact,
  BaselineMixFact,
  PreflopVerdict,
  TrainingGradeOutput,
} from '../../engine-api';
import type { StreetBaselineState } from './streetBaseline';

/** What "Why this action?" may say about a preflop decision, or null without a baseline. */
export function mixFromPreflop(verdict: PreflopVerdict): BaselineMixFact | null {
  if (verdict.status !== 'ready') return null;
  // The table's mix is in fractions; the facts are in percent, like the played share.
  const percent = (share: number) => Math.round(share * 1000) / 10;
  const shares = [
    { kind: 'raise', pct: percent(verdict.mix.raise) },
    { kind: 'call', pct: percent(verdict.mix.call) },
    { kind: 'fold', pct: percent(verdict.mix.fold) },
  ] as const;
  const top = shares.reduce((best, s) => (s.pct > best.pct ? s : best));
  // The preflop tables do not separate calling from checking.
  const named = (kind: 'raise' | 'call' | 'fold'): BaselineActionFact => ({
    kind: kind === 'call' ? 'call_or_check' : kind,
  });
  return {
    played: named(verdict.played),
    playedPct: verdict.playedBaselinePct,
    band: verdict.band,
    top: named(top.kind),
    topPct: top.pct,
    source: 'preflop_tables',
    ...(verdict.callersIgnored ? { callersIgnored: verdict.callersIgnored } : {}),
  };
}

/** The same for a flop, turn or river baseline that has been run. */
export function mixFromStreet(
  state: StreetBaselineState,
): { readonly mix: BaselineMixFact; readonly evGapBb?: number } | null {
  if (state.status !== 'ready') return null;
  const played = state.options[state.playedIndex];
  if (!played) return null;
  const top = state.options.reduce((best, o) => (o.freqPct > best.freqPct ? o : best));
  const named = (o: typeof played): BaselineActionFact => ({
    kind: o.kind as BaselineActionFact['kind'],
    ...(o.amountBb !== null && (o.kind === 'bet' || o.kind === 'raise' || o.kind === 'all_in')
      ? { amountBb: o.amountBb }
      : {}),
  });
  const outsideRange = state.heroLeftRangeOn
    ? { since: state.heroLeftRangeOn }
    : state.heroOutsideBaselineRange
      ? {}
      : null;
  return {
    mix: {
      played: named(played),
      playedPct: state.playedPct,
      band: state.band,
      top: named(top),
      topPct: top.freqPct,
      source: state.street === 'flop' ? 'flop_model' : 'street_solve',
      ...(outsideRange ? { outsideRange } : {}),
      ...(state.sizeMatch ? { sizeRead: state.sizeMatch } : {}),
    },
    ...(state.evGapBb !== undefined ? { evGapBb: state.evGapBb } : {}),
  };
}

/** The same for a graded quick drill. The drill has its own verdict, so no band is given. */
export function mixFromDrill(
  grade: Pick<
    TrainingGradeOutput,
    'baselineTier' | 'chosenActionType' | 'chosenPct' | 'bestActionType' | 'bestPct'
  >,
): BaselineMixFact | null {
  const { chosenActionType: chosen, chosenPct, bestActionType: best, bestPct } = grade;
  if (grade.baselineTier === 'unavailable' || chosenPct === null || best === null || bestPct === null) {
    return null;
  }
  return {
    played: { kind: chosen === 'bet' ? 'raise' : chosen },
    playedPct: chosenPct,
    top: { kind: best },
    topPct: bestPct,
    source: 'preflop_tables',
  };
}
