import {
  CANONICAL_12_FLOPS,
  type CanonicalFlopSpec,
  type HoldemWeightedRange,
} from '../../engine-api';
import { computePostflopRangeBreakdown } from '../equity/rangeBreakdown';

export { CANONICAL_12_FLOPS, type CanonicalFlopSpec };

export type TexturePresetId = 'btn_open' | 'co_open' | 'utg_open' | 'bb_defend';

export const TEXTURE_SUBSET_PRESETS: Readonly<Record<TexturePresetId, string>> = {
  btn_open: '22+, A2s+, K5s+, Q7s+, J8s+, T8s+, 97s+, 87s, 76s, 65s, 54s, A9o+, KTo+, QTo+, JTo',
  co_open: '22+, A2s+, K8s+, Q9s+, J9s+, T8s+, 98s, 87s, 76s, ATo+, KJo+, QJo',
  utg_open: '66+, ATs+, KJs+, QJs, JTs, AQo+, KQo',
  bb_defend: '22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 96s+, 86s+, 75s+, 64s+, 54s, A7o+, K9o+, Q9o+, J9o+, T9o',
};

export interface TextureSubsetRow {
  readonly flop: CanonicalFlopSpec;
  readonly setsPlusPct: number;
  readonly twoPairPlusPct: number;
  readonly topPairPlusPct: number;
  readonly drawsPct: number;
  readonly continuePct: number;
  readonly airPct: number;
}

function roundTenth(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeTextureSubsetReport(
  range: HoldemWeightedRange,
): readonly TextureSubsetRow[] {
  return CANONICAL_12_FLOPS.map((flop) => {
    const bd = computePostflopRangeBreakdown(range, flop.cards);
    if (!bd) {
      return {
        flop,
        setsPlusPct: 0,
        twoPairPlusPct: 0,
        topPairPlusPct: 0,
        drawsPct: 0,
        continuePct: 0,
        airPct: 100,
      };
    }

    const share = (id: string) =>
      bd.buckets.find((b) => b.id === id)?.sharePct ?? 0;

    const setsPlus = share('sets_plus');
    const twoPair = share('two_pair');
    const topOver = share('top_overpair');
    const midWeak = share('mid_weak_pair');
    const comboDraw = share('combo_draw');
    const fsDraw = share('flush_straight_draw');
    const air = share('air');

    const setsPlusPct = roundTenth(setsPlus);
    const twoPairPlusPct = roundTenth(setsPlus + twoPair);
    const topPairPlusPct = roundTenth(twoPairPlusPct + topOver);
    const drawsPct = roundTenth(comboDraw + fsDraw);
    const continuePct = roundTenth(topPairPlusPct + midWeak + drawsPct);

    return {
      flop,
      setsPlusPct,
      twoPairPlusPct,
      topPairPlusPct,
      drawsPct,
      continuePct,
      airPct: roundTenth(air),
    };
  });
}
