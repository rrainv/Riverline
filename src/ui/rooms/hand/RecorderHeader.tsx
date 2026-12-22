import { getSharedReviewStore } from '../../../domain/review';
import { navigateTo } from '../../../domain/shellState';
import { loc, t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Kbd } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { cx } from '../../kit/state';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';
import { formatCardGlyph, heroCardSuitClasses } from './handRoomFormat';

/** Title, game preset, seats and the hand's own actions. */
export function RecorderHeader({ model }: { model: HandRoomModel }) {
  const { tablePreset, seatCount, heroCards, state, inputMode, linkedNightId, shortcuts, handleSave, tablePresetOptions, seatCountOptions, heroPositionLabel, handleCopyScript, rulesOpen, setRulesOpen, savedNotice, copiedNotice, lastSavedRecord, equityOverlayOpen, setEquityOverlayOpen, store, onReturnToNight } = model;
  return (
    <>
      <header className={cx(styles.roomHeader, state.terminal.isTerminal && styles.roomHeaderSettled)}>
        <div className={styles.headingGroup}>
          <div className={styles.studioMetaRow}>
            <span
              className={cx(styles.recPill, state.terminal.isTerminal && styles.recPillSettled)}
              role="status"
              aria-live="polite"
            >
              <span
                className={cx(styles.recDot, state.terminal.isTerminal && styles.recDotSettled)}
                aria-hidden="true"
              />
              REC
            </span>
            <h1 className={styles.roomTitle}>{t('recorder.title')}</h1>
            {heroCards[0] && heroCards[1] && (
              <span className={styles.studioHeroPill} dir="ltr">
                <span>{heroPositionLabel}</span>
                <span
                  className={cx(
                    styles.studioHeroCard,
                    heroCardSuitClasses(heroCards[0]),
                  )}
                >
                  {formatCardGlyph(heroCards[0])}
                </span>
                <span
                  className={cx(
                    styles.studioHeroCard,
                    heroCardSuitClasses(heroCards[1]),
                  )}
                >
                  {formatCardGlyph(heroCards[1])}
                </span>
              </span>
            )}
          </div>
        </div>

        <div className={styles.headerControls}>
          <SegmentedControl
            ariaLabel={t('recorder.preset.label')}
            options={tablePresetOptions}
            value={tablePreset}
            onChange={(next) => store.setTablePreset(next)}
          />
          <SegmentedControl
            ariaLabel={t('recorder.seats.label')}
            options={seatCountOptions}
            value={String(seatCount) as '6' | '8'}
            onChange={(next) => store.setSeatCount(Number(next) as 6 | 8)}
          />
          <div className={styles.headerButtons}>
            <Button
              variant="secondary"
              confirmed={copiedNotice}
              onClick={() => void handleCopyScript()}
            >
              {copiedNotice
                ? loc('Copied!', 'Скопировано!', 'הועתק!')
                : loc('Copy Hand Script', 'Копировать запись', 'העתק תמליל יד')}
            </Button>
            <button
              type="button"
              className={styles.rulesToggleBtn}
              aria-expanded={rulesOpen}
              onClick={() => setRulesOpen((prev) => !prev)}
            >
              {t('recorder.rules.toggleBtn')}
            </button>
            <Button variant="secondary" onClick={() => store.resetHand()}>
              {t('recorder.actions.newHand')}
            </Button>
            <Button
              variant={
                inputMode === 'tap' && (state.phase === 'terminal' || state.phase === 'showdown')
                  ? 'primary'
                  : 'secondary'
              }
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
            {lastSavedRecord && lastSavedRecord.payload.handId === state.handId && (
              <Button
                variant="secondary"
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
            )}
            {linkedNightId && onReturnToNight && (
              <Button variant="secondary" onClick={() => onReturnToNight(linkedNightId)}>
                {t('recorder.actions.backToNight')}
              </Button>
            )}
            <ChipButton
              selected={equityOverlayOpen}
              onToggle={() => setEquityOverlayOpen((prev) => !prev)}
            >
              {t('equityOverlay.trigger')} <Kbd>{shortcuts.inlineEquity}</Kbd>
            </ChipButton>
          </div>
        </div>
      </header>
    </>
  );
}
