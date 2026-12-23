import { getSharedReviewStore } from '../../../domain/review';
import { startTour } from '../../../domain/onboarding/onboardingPrefs';
import { navigateTo } from '../../../domain/shellState';
import { t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { cx } from '../../kit/state';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';

/** Title, the table rules in one button, and the hand's own actions. */
export function RecorderHeader({ model }: { model: HandRoomModel }) {
  const { state, linkedNightId, handleSave, handleSaveAndReview, actionCount, formatSummaryText, rulesOpen, setRulesOpen, savedNotice, lastSavedRecord, store, onReturnToNight } = model;
  // Recording more after a save makes the saved copy old, so the hand can be analyzed afresh.
  const savedThisHand =
    lastSavedRecord &&
    lastSavedRecord.payload.handId === state.handId &&
    lastSavedRecord.payload.recordedActions.length === actionCount;
  return (
    <>
      <header className={cx(styles.roomHeader, state.terminal.isTerminal && styles.roomHeaderSettled)}>
        <h1 className={styles.roomTitle}>{t('recorder.title')}</h1>
        <button
          type="button"
          className={styles.rulesToggleBtn}
          aria-expanded={rulesOpen}
          onClick={() => setRulesOpen((prev) => !prev)}
        >
          <span>{t('recorder.rules.toggleBtn')}</span>
          <span className={styles.rulesSummary}>
            <PokerNotation>{formatSummaryText}</PokerNotation>
          </span>
        </button>
          <div className={styles.headerButtons}>
            {actionCount === 0 && (
              <Button variant="secondary" onClick={() => startTour('record-review')}>
                {t('tour.showMe')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => store.resetHand()}>
              {t('recorder.actions.newHand')}
            </Button>
            <Button
              variant="secondary"
              confirmed={savedNotice}
              tourAnchor="recorder-save"
              onClick={() => void handleSave()}
            >
              {state.terminal.isTerminal
                ? t('recorder.actions.saveHand')
                : t('recorder.actions.saveSpot')}
            </Button>
            {savedNotice && (
              <span className={styles.savedTag} role="status">
                {t('recorder.actions.saved')}
              </span>
            )}
            {savedThisHand ? (
              <Button
                variant="primary"
                tourAnchor="recorder-open-review"
                onClick={() => {
                  const reviewStore = getSharedReviewStore();
                  reviewStore.openSavedHand(lastSavedRecord);
                  reviewStore.setActiveSideTab('review');
                  navigateTo('review');
                }}
              >
                {t('review.actions.openReview')}
              </Button>
            ) : (
              <Button
                variant={state.terminal.isTerminal ? 'primary' : 'secondary'}
                disabled={actionCount === 0}
                onClick={() => void handleSaveAndReview()}
              >
                {t('recorder.actions.analyze')}
              </Button>
            )}
            {linkedNightId && onReturnToNight && (
              <Button variant="secondary" onClick={() => onReturnToNight(linkedNightId)}>
                {t('recorder.actions.backToNight')}
              </Button>
            )}
          </div>
      </header>
    </>
  );
}
