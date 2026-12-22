import { useRef } from 'preact/hooks';
import type { PokerState } from '../../../../engine';

import { HandMotionSnapshot, HandMotionTracker } from './handRoomFormat';
/** What changed on the table since the last render, so only new cards and chips move. */
export function useHandMotion(
  state: PokerState,
  heroCards: HandMotionSnapshot['heroCards'],
  actionCount: number,
  allowCardMotion: boolean,
) {
  const motionRef = useRef<HandMotionTracker>({
    lastSig: null,
    prev: null,
    dealHeroIndices: new Set<number>(),
    dealBoardFrom: 0,
    foldedSeatIds: new Set<string>(),
    revealedSeatIds: new Set<string>(),
    chipTrigger: 0,
    chipSeats: [],
  });

  const curFoldedIds = new Set(state.players.filter((p) => p.folded).map((p) => p.playerId));
  const curRevealedIds = new Set(
    state.players
      .filter((p) => p.playerId !== 'hero' && !p.folded && Array.isArray(p.holeCards))
      .map((p) => p.playerId),
  );
  const curContributingSeats = state.players
    .filter((p) => p.streetContributionMilliBb > 0)
    .map((p) => p.playerId);
  const curActiveSeats = state.players.filter((p) => !p.folded).map((p) => p.playerId);
  const isSettledNow = state.phase === 'showdown' || state.terminal.isTerminal;

  const curMotionSnapshot: HandMotionSnapshot = {
    handId: state.handId ?? '',
    heroCards: [heroCards[0], heroCards[1]],
    board: [...state.board],
    street: state.street,
    potMilliBb: state.potMilliBb,
    actionCount,
    isSettled: isSettledNow,
    foldedIds: curFoldedIds,
    revealedIds: curRevealedIds,
    contributingSeatIds: curContributingSeats,
    activeNonFoldedSeatIds: curActiveSeats,
  };

  const curMotionSig = [
    curMotionSnapshot.handId,
    curMotionSnapshot.heroCards.join(','),
    curMotionSnapshot.board.join(','),
    curMotionSnapshot.street,
    curMotionSnapshot.potMilliBb,
    curMotionSnapshot.actionCount,
    curMotionSnapshot.isSettled ? 1 : 0,
    [...curFoldedIds].join(','),
    [...curRevealedIds].join(','),
    curContributingSeats.join(','),
  ].join('|');

  if (!allowCardMotion) {
    motionRef.current.dealHeroIndices = new Set<number>();
    motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
    motionRef.current.foldedSeatIds = new Set<string>();
    motionRef.current.revealedSeatIds = new Set<string>();
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  } else if (motionRef.current.lastSig !== curMotionSig) {
    const prev = motionRef.current.prev;
    if (!prev || prev.handId !== curMotionSnapshot.handId) {
      motionRef.current.dealHeroIndices =
        curMotionSnapshot.board.length === 0 && !curMotionSnapshot.isSettled
          ? new Set([0, 1])
          : new Set<number>();
      motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
      motionRef.current.foldedSeatIds = new Set<string>();
      motionRef.current.revealedSeatIds = new Set<string>();
    } else {
      const nextDealHero = new Set<number>();
      if (curMotionSnapshot.heroCards[0] !== prev.heroCards[0]) nextDealHero.add(0);
      if (curMotionSnapshot.heroCards[1] !== prev.heroCards[1]) nextDealHero.add(1);
      motionRef.current.dealHeroIndices = nextDealHero;

      const isUndo =
        curMotionSnapshot.board.length < prev.board.length ||
        curMotionSnapshot.actionCount < prev.actionCount;

      if (isUndo) {
        motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
        motionRef.current.foldedSeatIds = new Set<string>();
        motionRef.current.revealedSeatIds = new Set<string>();
      } else {
        if (curMotionSnapshot.board.length > prev.board.length) {
          motionRef.current.dealBoardFrom = prev.board.length;
        }
        motionRef.current.foldedSeatIds = new Set(
          [...curFoldedIds].filter((id) => !prev.foldedIds.has(id)),
        );
        motionRef.current.revealedSeatIds = new Set(
          [...curRevealedIds].filter((id) => !prev.revealedIds.has(id)),
        );

        const streetChanged = prev.street !== curMotionSnapshot.street;
        const settledNow = !prev.isSettled && curMotionSnapshot.isSettled;
        if (
          (streetChanged || settledNow) &&
          (prev.contributingSeatIds.length > 0 ||
            curMotionSnapshot.potMilliBb > prev.potMilliBb)
        ) {
          motionRef.current.chipTrigger += 1;
          motionRef.current.chipSeats =
            prev.contributingSeatIds.length > 0
              ? [...prev.contributingSeatIds]
              : [...curMotionSnapshot.activeNonFoldedSeatIds];
        }
      }
    }
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  }

  return motionRef.current;
}
