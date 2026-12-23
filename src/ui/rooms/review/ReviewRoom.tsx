import { t } from '../../../i18n';
import { InlineEquityDrawer } from '../equity/InlineEquityDrawer';
import { MyPlayView } from './MyPlayView';
import { formatAmount } from './reviewFormatters';
import styles from './ReviewRoom.module.css';
import { ReviewRoomProps } from './reviewRoomFormat';

import { useReviewRoom } from './useReviewRoom';
import { deriveReviewedHand, type ReviewedHand } from './reviewedHand';
import { SavedHandsTab } from './SavedHandsTab';
import { ReviewSummaryBar } from './ReviewSummaryBar';
import { ReviewStage } from './ReviewStage';
import { ReviewInspector } from './ReviewInspector';
export type { ReviewRoomProps, ReviewOpenInEquityInput, ReviewDrillDecisionInput } from './reviewRoomFormat';

export function ReviewRoom(props: ReviewRoomProps) {
  const room = useReviewRoom(props);
  if (room.activeTab === 'myPlay') {
    return <MyPlayView store={room.store} />;
  }

  if (room.activeTab === 'saved') return <SavedHandsTab model={room} />;

  return <ReviewHand model={deriveReviewedHand(room)} />;
}

/** The open hand. */
function ReviewHand({ model }: { model: ReviewedHand }) {
  const { store, record, currentDecision, evalData, activeNote, unit, equityOverlayOpen, setEquityOverlayOpen, rangeTextFor } = model;
  return (
    <section className={styles.room} aria-label={t('review.title')}>
      <ReviewSummaryBar model={model} />

      <div className={styles.mainGrid}>
        {/* LEFT STAGE: Decision timeline + full-size Felt Table + clean playback bar */}
        <ReviewStage model={model} />

        {/* RIGHT INSPECTOR: Integrated 3-tab panel (Verdict & EV | What-If & Share | Notes) */}
        <ReviewInspector model={model} />
      </div>

      <InlineEquityDrawer
        open={equityOverlayOpen}
        onToggle={() => setEquityOverlayOpen((prev) => !prev)}
        onClose={() => setEquityOverlayOpen(false)}
        heroCards={
          record.payload.heroCards.length === 2
            ? ([record.payload.heroCards[0]!, record.payload.heroCards[1]!] as const)
            : null
        }
        baseBoard={currentDecision?.boardAtDecision ?? []}
        revealedVillainCards={
          evalData.villainRevealedCards && evalData.villainRevealedCards.length === 2
            ? ([evalData.villainRevealedCards[0]!, evalData.villainRevealedCards[1]!] as const)
            : null
        }
        villainLabel={
          evalData.villainPositionLabel
            ? t('review.decision.villainRow', { position: evalData.villainPositionLabel })
            : undefined
        }
        rangeTextFor={rangeTextFor}
        defaultSource={evalData.villainRevealedCards ? 'showed' : 'standard'}
        priceFacts={
          currentDecision && currentDecision.facingBet && currentDecision.requiredEquityPct !== null
            ? {
                requiredPct: currentDecision.requiredEquityPct,
                callLabel: formatAmount(
                  currentDecision.callEconomics.callCommitmentMilliBb / 1000,
                  unit,
                ),
                potLabel: formatAmount(
                  currentDecision.callEconomics.actorContestablePotAfterCallMilliBb / 1000,
                  unit,
                ),
              }
            : null
        }
        onPinNote={(summaryLine) => {
          const existing = (activeNote?.customText ?? '').trim();
          const nextText = existing ? `${existing} | ${summaryLine}` : summaryLine;
          void store.setThinkingCustomText(nextText);
        }}
      />
    </section>
  );
}

