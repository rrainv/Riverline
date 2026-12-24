import type { HomeGameUnitPresetId } from '../../../engine-api';
import { startTour } from '../../../domain/onboarding/onboardingPrefs';
import { formatNumber, loc, t } from '../../../i18n';
import { NIGHTS_TAB_IDS, type NightsStore, type NightsTabId } from '../../../domain/nights';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { SegmentedControl } from '../../kit/choice/Choice';
import { Toast } from '../../kit/overlay/Overlay';
import { cx } from '../../kit/state';
import { TeacherStrip, type TeacherBullet } from '../../kit/teacher-strip/TeacherStrip';
import { formatNightAmountText, NightAmount } from './nightsFormatters';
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
    seatCount?: 6 | 8,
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
  const acc = store.activeAccountingSignal.value;
  const readiness = store.settleReadinessSignal.value;
  const settlement = store.settlementSignal.value;

  const nightSummary = (() => {
    if (!night || !acc) return null;
    const currency = night.session.currency;
    const isSettled = night.session.status === 'completed';
    const playerCount = acc.participantResults.length;
    const cashedOutCount = acc.participantResults.filter((p) => p.status === 'cashed_out').length;
    const playingCount = Math.max(0, playerCount - cashedOutCount);
    const totalBuyIns = acc.participantResults.reduce((sum, p) => sum + p.buyInCount, 0);
    const handsCount = night.linkedHands.length;
    const totalInText = formatNightAmountText(store.engine, acc.totalInMinor, currency);
    const totalOutText = formatNightAmountText(store.engine, acc.totalOutMinor, currency);
    const onTableMinor = acc.totalInMinor - acc.totalOutMinor;
    const onTableText = formatNightAmountText(store.engine, Math.abs(onTableMinor), currency);

    const isImbalanced = Boolean(
      !isSettled &&
        readiness &&
        !readiness.ok &&
        (readiness.reason === 'more_in_than_out' || readiness.reason === 'more_out_than_in'),
    );
    const isBalanced = Boolean(isSettled || readiness?.ok);
    const statusTone: 'ok' | 'danger' | 'warn' = isBalanced
      ? 'ok'
      : isImbalanced
        ? 'danger'
        : 'warn';

    const statusBadge = isSettled
      ? t('nights.status.settled')
      : readiness?.ok
        ? t('nights.gate.balanced')
        : isImbalanced
          ? loc(
              `Off by ${onTableText}`,
              `Расхождение ${onTableText}`,
              `הפרש של ${onTableText}`,
            )
          : loc(
              `${onTableText} live`,
              `В игре ${onTableText}`,
              `${onTableText} על השולחן`,
            );

    const transferCount = settlement?.transfers.length ?? 0;

    const mood = isBalanced
      ? ('approving' as const)
      : isImbalanced
        ? ('stern' as const)
        : ('speaking' as const);
    const accent = isBalanced
      ? ('emerald' as const)
      : isImbalanced
        ? ('coral' as const)
        : ('brass' as const);

    const ruPlural = (n: number, one: string, few: string, many: string) => {
      const m10 = n % 10;
      const m100 = n % 100;
      if (m10 === 1 && m100 !== 11) return one;
      if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
      return many;
    };
    const handsHe = handsCount === 1 ? 'יד אחת מתועדת' : `${handsCount} ידיים מתועדות`;
    const message = isSettled
      ? loc(
          `${night.session.title} is settled with ${playerCount} players and ${totalInText} total in (${handsCount} ${handsCount === 1 ? 'hand' : 'hands'} logged).`,
          `${night.session.title} закрыт: ${playerCount} игроков, всего в игре ${totalInText} (записано раздач: ${handsCount}).`,
          `${night.session.title} סגור ומאוזן עם ${playerCount} שחקנים וסה"כ ${totalInText} בשולחן (${handsHe}).`,
        )
      : readiness?.ok
        ? loc(
            `Ledger balanced at ${totalInText} across ${playerCount} players. Ready to settle in ${transferCount} transfer${transferCount === 1 ? '' : 's'}.`,
            `Баланс сошёлся на ${totalInText} (${playerCount} игроков). Готово к расчёту за ${transferCount} ${ruPlural(transferCount, 'перевод', 'перевода', 'переводов')}.`,
            `המאזן סגור על ${totalInText} בין ${playerCount} שחקנים. מוכן להתחשבנות ב-${transferCount === 1 ? 'העברה אחת' : `${transferCount} העברות`}.`,
          )
        : isImbalanced
          ? loc(
              `Ledger is off by ${onTableText} (${totalInText} in vs ${totalOutText} out). Check stacks or reconcile in Settle.`,
              `Расхождение в балансе ${onTableText} (вход ${totalInText}, выход ${totalOutText}). Проверьте стеки или выровняйте в расчёте.`,
              `יש הפרש של ${onTableText} במאזן (נכנס ${totalInText} מול יצא ${totalOutText}). בדקו ספירה או אזנו בהתחשבנות.`,
            )
          : loc(
              `${night.session.title}: ${playerCount} players, ${totalInText} in (${totalBuyIns} buy-in${totalBuyIns === 1 ? '' : 's'}), ${playingCount} still playing. Log standout hands while fresh.`,
              `${night.session.title}: ${playerCount} игроков, ${totalInText} в банке (${totalBuyIns} ${ruPlural(totalBuyIns, 'бай-ин', 'бай-ина', 'бай-инов')}), ещё играют ${playingCount}. Запишите ключевые раздачи по горячим следам.`,
              `${night.session.title}: ${playerCount} שחקנים, ${totalInText} בקופה (${totalBuyIns === 1 ? 'כניסה אחת' : `${totalBuyIns} כניסות`}), ${playingCount} עדיין משחקים. תעדו ידיים מרכזיות בזמן אמת.`,
            );

    const bullets: TeacherBullet[] = [
      {
        label: loc('Buy-ins & pot', 'Бай-ины и банк', 'כניסות וקופה'),
        detail: loc(
          `${totalInText} total in across ${totalBuyIns} entries · ${totalOutText} cashed out.`,
          `Всего внесено ${totalInText} (${totalBuyIns} записей) · выведено ${totalOutText}.`,
          `סה"כ ${totalInText} ב-${totalBuyIns} כניסות · ${totalOutText} נפדו.`,
        ),
      },
      {
        label: loc('Balance status', 'Статус баланса', 'סטטוס מאזן'),
        detail: isBalanced
          ? loc(
              `All ${playerCount} players cashed out cleanly with zero discrepancy.`,
              `Все ${playerCount} игроков рассчитались без расхождений.`,
              `כל ${playerCount} השחקנים יצאו במאזן מדויק ללא הפרש.`,
            )
          : isImbalanced
            ? loc(
                `Discrepancy of ${onTableText} remains. Open Settle to assign or split it.`,
                `Остаётся расхождение ${onTableText}. Откройте «Расчёт» для выравнивания.`,
                `נשאר הפרש של ${onTableText}. פתחו התחשבנות כדי לשייך או לחלק.`,
              )
            : loc(
                `${cashedOutCount}/${playerCount} cashed out · ${onTableText} still on the felt.`,
                `Вышли ${cashedOutCount}/${playerCount} · на столе ещё ${onTableText}.`,
                `${cashedOutCount}/${playerCount} יצאו · ${onTableText} עדיין על השולחן.`,
              ),
      },
      {
        label: loc('Key hands', 'Ключевые раздачи', 'ידיים מרכזיות'),
        detail:
          handsCount > 0
            ? loc(
                `${handsCount} hand${handsCount === 1 ? '' : 's'} linked to this night. Ready for morning-after Review.`,
                `Привязано раздач: ${handsCount}. Готовы к разбору на следующий день.`,
                `${handsCount === 1 ? 'יד אחת מקושרת לערב זה. מוכנה לניתוח בסקירה.' : `${handsCount} ידיים מקושרות לערב זה. מוכנות לניתוח בסקירה.`}`,
              )
            : loc(
                'No hands logged yet. Jot down big pots in shorthand for morning-after study.',
                'Раздач пока нет. Запишите крупные банки шортхэндом для разбора.',
                'עדיין לא תועדו ידיים. רשמו קופות גדולות בקיצור ללימוד למחרת.',
              ),
      },
    ];

    const action =
      !isSettled && (readiness?.ok || isImbalanced) && activeTab !== 'settle'
        ? {
            label: loc('Go to settle', 'Перейти к расчёту', 'עבור להתחשבנות'),
            onClick: () => store.setActiveTab('settle'),
          }
        : activeTab !== 'hands'
          ? {
              label: loc('Log key hand', 'Записать раздачу', 'תעד יד מפתח'),
              onClick: () => store.setActiveTab('hands'),
            }
          : !isSettled
            ? {
                label: loc('Go to settle', 'К расчёту', 'להתחשבנות'),
                onClick: () => store.setActiveTab('settle'),
              }
            : undefined;

    return {
      currency,
      playerCount,
      cashedOutCount,
      totalBuyIns,
      handsCount,
      statusTone,
      statusBadge,
      mood,
      accent,
      message,
      bullets,
      action,
    };
  })();

  return (
    <div className={styles.room}>
      {(night || !hideTabStrip) && !(night && activeTab === 'dealer') && (
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <div className={styles.titleRow}>
              <h1 className={styles.roomTitle}>{t('nights.title')}</h1>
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
            <p className={styles.roomSubtitle}>{t('nights.subtitle')}</p>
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
            {night && (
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

      {night && acc && nightSummary && activeTab !== 'dealer' && (
        <>
          <section
            className={styles.bentoStrip}
            aria-label={loc('Night KPI summary', 'Сводка вечера', 'סיכום מדדי הערב')}
          >
            <div className={styles.bentoTile}>
              <div className={styles.bentoTileHead}>
                <span className={styles.bentoLabel}>{t('nights.gate.totalIn')}</span>
              </div>
              <div className={styles.bentoValueRow}>
                <span className={cx(styles.bentoValue, styles.bentoValueAccent)}>
                  <NightAmount
                    engine={store.engine}
                    amountMinor={acc.totalInMinor}
                    currency={nightSummary.currency}
                  />
                </span>
              </div>
              <span className={styles.bentoSub}>
                {loc(
                  `${formatNumber(nightSummary.totalBuyIns)} buy-in${nightSummary.totalBuyIns === 1 ? '' : 's'} logged`,
                  `Записано бай-инов: ${formatNumber(nightSummary.totalBuyIns)}`,
                  `${formatNumber(nightSummary.totalBuyIns)} כניסות נרשמו`,
                )}
              </span>
            </div>

            <div className={styles.bentoTile}>
              <div className={styles.bentoTileHead}>
                <span className={styles.bentoLabel}>{t('nights.summary.players')}</span>
              </div>
              <div className={styles.bentoValueRow}>
                <span className={styles.bentoValue}>{formatNumber(nightSummary.playerCount)}</span>
              </div>
              <span className={styles.bentoSub}>
                {nightSummary.cashedOutCount === nightSummary.playerCount
                  ? loc('All cashed out', 'Все рассчитались', 'כולם פדו צ׳יפים')
                  : loc(
                      `${formatNumber(nightSummary.cashedOutCount)} / ${formatNumber(nightSummary.playerCount)} cashed out`,
                      `Вышли ${formatNumber(nightSummary.cashedOutCount)} / ${formatNumber(nightSummary.playerCount)}`,
                      `${formatNumber(nightSummary.cashedOutCount)} / ${formatNumber(nightSummary.playerCount)} יצאו`,
                    )}
              </span>
            </div>

            <div className={styles.bentoTile}>
              <div className={styles.bentoTileHead}>
                <span className={styles.bentoLabel}>
                  {loc('Hands logged', 'Записано раздач', 'ידיים מתועדות')}
                </span>
              </div>
              <div className={styles.bentoValueRow}>
                <span className={styles.bentoValue}>{formatNumber(nightSummary.handsCount)}</span>
              </div>
              <span className={styles.bentoSub}>
                {nightSummary.handsCount > 0
                  ? loc('Linked to morning Review', 'Связаны с разбором', 'מקושרות לניתוח ב-Review')
                  : loc('Tap Hands to capture a pot', 'Откройте «Раздачи» для записи', 'עברו לידיים כדי לתעד קופה')}
              </span>
            </div>
          </section>

          <TeacherStrip
            mood={nightSummary.mood}
            accent={nightSummary.accent}
            eyebrow={loc('Night Debrief', 'Разбор вечера', 'סיכום ערב')}
            showMe={{ label: t('tour.showMe'), onClick: () => startTour('game-night') }}
            message={nightSummary.message}
            bullets={nightSummary.bullets}
            action={nightSummary.action}
            compact
          />
        </>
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
