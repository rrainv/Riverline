import {
  REPLAY_FRAME_OPERATIONS,
  type TrainingDrillTarget,
} from '../../../engine-api';
import type {
  CounterfactualRangeId,
  ReplayFrameMeta,
  ReviewStore,
} from '../../../domain/review';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import type { EquityStreet, SavedObjectTagId, ThinkingReasonId } from '../../../domain/storage';
import { t } from '../../../i18n';
import {
  type SeatEmblem,
} from '../../kit/felt-table/FeltTable';
import { parseCardCode } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { formatAmount, formatStreetName, formatActionWord } from './reviewFormatters';
import styles from './ReviewRoom.module.css';


export interface ReviewMotionSnapshot {
  readonly recordId: string;
  readonly frameIndex: number;
  readonly board: readonly string[];
  readonly street: string;
  readonly potMilliBb: number;
  readonly isSettled: boolean;
  readonly foldedIds: ReadonlySet<string>;
  readonly revealedIds: ReadonlySet<string>;
  readonly contributingSeatIds: readonly string[];
  readonly activeNonFoldedSeatIds: readonly string[];
}

export interface ReviewMotionTracker {
  lastSig: string | null;
  prev: ReviewMotionSnapshot | null;
  dealHero: boolean;
  dealBoardFrom: number;
  foldedSeatIds: ReadonlySet<string>;
  revealedSeatIds: ReadonlySet<string>;
  chipTrigger: number;
  chipSeats: readonly string[];
}

export interface ReviewOpenInEquityInput {
  readonly board: readonly string[];
  readonly players: readonly {
    readonly label: string;
    readonly rawInput: string;
    readonly isHero: boolean;
  }[];
  readonly potBeforeBetBb?: number;
  readonly betToCallBb?: number;
  readonly remainingStackBb?: number;
}

export interface ReviewDrillDecisionInput {
  readonly position: string;
  readonly heroCards: readonly [string, string];
  readonly target: TrainingDrillTarget;
}

export interface ReviewRoomProps {
  readonly store: ReviewStore;
  readonly onOpenInEquity?: (input: ReviewOpenInEquityInput) => void;
  readonly onDrillDecision?: (input: ReviewDrillDecisionInput) => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
}

export const SEAT_EMBLEMS: readonly SeatEmblem[] = ['wave', 'bars', 'prism', 'orbits', 'arc', 'grid', 'pie', 'eye'];
export const THINKING_REASONS: readonly ThinkingReasonId[] = [
  'stealing',
  'value',
  'draw',
  'pot_committed',
  'bluff_catch',
];
export const HAND_TAGS: readonly SavedObjectTagId[] = ['review_later', 'unsure', 'study'];
export const STREET_ORDER: readonly EquityStreet[] = ['preflop', 'flop', 'turn', 'river'];
export const MINI_SUIT_GLYPH: Record<'s' | 'h' | 'd' | 'c', string> = {
  s: '\u2660\uFE0E',
  h: '\u2665\uFE0E',
  d: '\u2666\uFE0E',
  c: '\u2663\uFE0E',
};

export function renderMiniCard(code: string) {
  const parsed = parseCardCode(code);
  if (!parsed) {
    return (
      <span key={code} className={styles.miniCard}>
        {code}
      </span>
    );
  }
  const rank = parsed.rank === '10' ? 'T' : parsed.rank;
  const isRed = parsed.suit === 'h' || parsed.suit === 'd';
  return (
    <span
      key={code}
      className={cx(
        styles.miniCard,
        isRed && styles.miniCardRed,
        parsed.suit === 'd' && styles.miniCardDiamond,
        parsed.suit === 'c' && styles.miniCardClub,
      )}
    >
      {`${rank}${MINI_SUIT_GLYPH[parsed.suit]}`}
    </span>
  );
}

export function formatFrameLabel(
  frame: ReplayFrameMeta,
  unit: 'bb' | '₪',
  heroCards?: readonly string[],
  revealedCardsById?: Readonly<Record<string, readonly string[]>>,
): string {
  switch (frame.operation) {
    case REPLAY_FRAME_OPERATIONS.INITIALIZE_HAND:
      return t('review.replay.frameInit');
    case REPLAY_FRAME_OPERATIONS.DEAL_HOLE:
    case REPLAY_FRAME_OPERATIONS.DEAL_HOLE_OBSERVED:
      return t('review.replay.frameDealHole', {
        cards: heroCards ? heroCards.join(' ') : '',
      });
    case REPLAY_FRAME_OPERATIONS.DEAL_BOARD:
      return t('review.replay.frameBoard', {
        street: formatStreetName(frame.street),
        cards: frame.boardAdded ? frame.boardAdded.join(' ') : '',
      });
    case REPLAY_FRAME_OPERATIONS.REVEAL_HOLE: {
      const revealed = frame.revealedPlayerId
        ? revealedCardsById?.[frame.revealedPlayerId]
        : undefined;
      return t('review.replay.frameReveal', {
        position: frame.positionLabel ?? frame.revealedPlayerId ?? '',
        cards: revealed ? revealed.join(' ') : '',
      });
    }
    case REPLAY_FRAME_OPERATIONS.SHOWDOWN:
    case REPLAY_FRAME_OPERATIONS.RECORDED_SETTLEMENT:
      return t('review.replay.frameShowdown');
    default: {
      const pos = frame.positionLabel ?? frame.playerId ?? '';
      const act = formatActionWord(frame.actionType ?? frame.operation);
      if (
        frame.amountMilliBb !== undefined &&
        frame.actionType !== 'fold' &&
        frame.actionType !== 'check'
      ) {
        return t('review.replay.frameActionAmount', {
          position: pos,
          action: act,
          amount: formatAmount(frame.amountMilliBb / 1000, unit),
        });
      }
      return t('review.replay.frameAction', { position: pos, action: act });
    }
  }
}

export function formatCounterfactualLabel(mode: CounterfactualRangeId): string {
  switch (mode) {
    case 'showed':
      return t('review.decision.rangeShowed');
    case 'tight':
      return t('review.decision.rangeTight');
    case 'standard':
      return t('review.decision.rangeStandard');
    case 'loose':
      return t('review.decision.rangeLoose');
  }
}

/**
 * Hand review room (`/review`): frame replay, equity-vs-price decisions, counterfactual villain
 * ranges, Decisions vs luck separation, and the unified local Saved library.
 */
