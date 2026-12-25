import type { RecordedSeatCount } from '../../../domain/storage/types';
import type { HomeGameUnitPresetId } from '../../../engine-api';
import { loc, t } from '../../../i18n';
import { NIGHTS_TAB_IDS, type NightsStore, type NightsTabId } from '../../../domain/nights';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { SegmentedControl } from '../../kit/choice/Choice';
import { Toast } from '../../kit/overlay/Overlay';
import { cx } from '../../kit/state';
import { BlindsClockPanel } from './BlindsClockPanel';
import { NightsCreateDialog } from './NightsCreateDialog';
import { NightsDealerView } from './NightsDealerView';
import { NightsHandsView } from './NightsHandsView';
import { NightsLedgerView } from './NightsLedgerView';
import { NightsPastView } from './NightsPastView';
import styles from './NightsRoom.module.css';
import { NightsSettleView } from './NightsSettleView';

export interface NightsRoomProps {
  readonly store: NightsStore;
  readonly hideTabStrip?: boolean;
  readonly onRecordFullHand: (
    nightSessionId: string,
    unitPreset: HomeGameUnitPresetId,
    seatCount?: RecordedSeatCount,
    nightTitle?: string,
    heroCards?: readonly [string, string],
    heroSeatIndex?: number,
    startingStackBb?: number,
  ) => void;
  readonly onOpenHandInReview: (handObjectId: string) => void;
}

export function NightsRoom({
  store,
  hideTabStrip = false,
  onRecordFullHand,
  onOpenHandInReview,
}: NightsRoomProps) {
  const activeTab = store.activeTabSignal.value;
  const night = store.activeNightSignal.value;
  const readiness = store.settleReadinessSignal.value;

  // The one thing to do next, shown beside the night's name.
  const action = (() => {
    if (!night || night.session.status === 'completed') return null;
    const canSettle =
      readiness?.ok ||
      (readiness && !readiness.ok && (readiness.reason === 'more_in_than_out' || readiness.reason === 'more_out_than_in'));
    if (canSettle && activeTab !== 'settle') {
      return { label: loc('Go to settle', 'Перейти к расчёту', 'עבור להתחשבנות'), tab: 'settle' as const };
    }
    if (activeTab !== 'hands') {
      return { label: loc('Log key hand', 'Записать раздачу', 'תעד יד מפתח'), tab: 'hands' as const };
    }
    return null;
  })();

  return (
    <div className={cx(styles.room, (activeTab === 'hands' || activeTab === 'past') && styles.roomNarrow)}>
      {(night || !hideTabStrip) && !(night && activeTab === 'dealer') && (
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <div className={styles.titleRow}>
              <h1 className={styles.roomTitle}>{night ? night.session.title : t('nights.title')}</h1>
              {night && (
                <Chip>
                  {night.session.currency.unitPreset === 'ils'
                    ? t('nights.units.ils')
                    : t('nights.units.chips')}
                </Chip>
              )}
              {night?.session.status === 'completed' && (
                <Chip>{t('nights.status.settled')}</Chip>
              )}
            </div>
            {!night && <p className={styles.roomSubtitle}>{t('nights.subtitle')}</p>}
          </div>

          <div className={styles.headerControls} data-tour="nights-tabs">
            {!hideTabStrip && (
              <SegmentedControl<NightsTabId>
                ariaLabel={t('nights.title')}
                value={activeTab}
                onChange={(tab) => store.setActiveTab(tab)}
                options={NIGHTS_TAB_IDS.map((tabId) => ({
                  value: tabId,
                  label:
                    tabId === 'ledger'
                      ? t('nights.rail.ledger')
                      : tabId === 'dealer'
                        ? loc('Dealer', 'Дилер', 'דילר')
                        : tabId === 'hands'
                          ? t('nights.rail.hands')
                          : tabId === 'settle'
                            ? t('nights.rail.settle')
                            : tabId === 'clock'
                              ? loc('Clock', 'Таймер', 'שעון')
                              : t('nights.rail.past'),
                }))}
              />
            )}
            {action && (
              <Button variant="primary" onClick={() => store.setActiveTab(action.tab)}>
                {action.label}
              </Button>
            )}
            {night && activeTab !== 'past' && (
              <Button
                variant="secondary"
                tourAnchor="nights-new"
                onClick={() => store.setCreateModalOpen(true)}
              >
                {t('nights.actions.newNight')}
              </Button>
            )}
          </div>
        </header>
      )}

      {activeTab === 'ledger' && <NightsLedgerView store={store} />}
      {activeTab === 'dealer' && <NightsDealerView store={store} />}
      {activeTab === 'hands' && (
        <NightsHandsView
          store={store}
          onRecordFullHand={onRecordFullHand}
          onOpenHandInReview={onOpenHandInReview}
        />
      )}
      {activeTab === 'settle' && (
        <NightsSettleView
          store={store}
          onOpenHandInReview={onOpenHandInReview}
          onGoHands={() => store.setActiveTab('hands')}
        />
      )}
      {activeTab === 'clock' && <BlindsClockPanel store={store} />}
      {activeTab === 'past' && <NightsPastView store={store} />}

      <NightsCreateDialog store={store} />

      <Toast
        open={Boolean(store.toastMessageSignal.value)}
        message={store.toastMessageSignal.value ?? ''}
        actionLabel={store.undoableEntryIdSignal.value ? t('kit.overlay.toastUndo') : undefined}
        onAction={() => void store.undoLastEntry()}
        onDismiss={() => store.dismissToast()}
      />
    </div>
  );
}
