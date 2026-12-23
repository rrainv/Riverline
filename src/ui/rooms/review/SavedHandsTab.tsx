import { getSharedHandCheck, type HandFinding } from '../../../domain/review/handCheck';
import { formatNumber, loc, t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Panel } from '../../kit/panel/Panel';
import { ProgressBar } from '../../kit/progress-bar/ProgressBar';
import { formatActionWord, formatStreetName } from './reviewFormatters';
import { renderMiniCard } from './reviewRoomFormat';
import { SavedLibraryView } from './SavedLibraryView';
import styles from './ReviewRoom.module.css';

import { type ReviewRoomState } from './useReviewRoom';

const SHOWN_FINDINGS = 5;

function findingText(finding: HandFinding): string {
  const pct = formatNumber(Math.round(finding.playedPct));
  if (finding.costBb === null) {
    return loc(
      `The baseline plays it your way ${pct}% of the time.`,
      `База играет так в ${pct}% случаев.`,
      `קו הבסיס משחק כך ב-${pct}% מהמקרים.`,
    );
  }
  if (finding.street === 'flop') {
    return loc(
      `Worth clearly less than the baseline's best action. It plays it your way ${pct}% of the time.`,
      `Заметно хуже лучшего действия базы. Она играет так в ${pct}% случаев.`,
      `שווה בבירור פחות מהפעולה הטובה ביותר של קו הבסיס, שמשחק כך ב-${pct}% מהמקרים.`,
    );
  }
  const cost = formatNumber(Math.round(finding.costBb * 10) / 10);
  return loc(
    `Gives up about ${cost} bb against the baseline's best action.`,
    `Уступает лучшему действию базы около ${cost} bb.`,
    `מוותר על כ-${cost} bb מול הפעולה הטובה ביותר של קו הבסיס.`,
  );
}

/** The saved hands and spots. */
export function SavedHandsTab({ model }: { model: ReviewRoomState }) {
  const { store, onOpenInEquity } = model;
  const check = getSharedHandCheck();
  const state = check.state.value;
  const running = state.status === 'running';
  const hands = store.savedHandsSignal.value;
  const progressLabel = loc(
    `Checking hand ${Math.min(state.done + 1, state.total)} of ${state.total}. You can leave this screen.`,
    `Проверяется раздача ${Math.min(state.done + 1, state.total)} из ${state.total}. Можно перейти на другой экран.`,
    `נבדקת יד ${Math.min(state.done + 1, state.total)} מתוך ${state.total}. אפשר לצאת מהמסך.`,
  );

  const open = (finding: HandFinding) => {
    const record = hands.find((h) => h.objectId === finding.objectId);
    if (!record) return;
    store.openSavedHand(record);
    store.selectDecision(finding.decisionIndex);
  };

  return (
    <>
      <section className={styles.room} aria-label={t('savedLibrary.heading')}>
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <h1 className={styles.roomTitle}>{t('savedLibrary.heading')}</h1>
            <p className={styles.roomSubtitle}>{t('savedLibrary.subtitle')}</p>
          </div>
          <div className={styles.headerControls}>
            {!running && (
              <Button variant="primary" disabled={hands.length === 0} onClick={() => void check.start(hands)}>
                {loc('Find hands worth a look', 'Найти раздачи для разбора', 'מצא ידיים ששווה לבדוק')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => store.setActiveSideTab('review')}>
              {t('review.side.review')}
            </Button>
          </div>
        </header>

        {state.status !== 'idle' && (
          <Panel
            title={loc('Worth a look', 'Стоит разобрать', 'שווה מבט')}
            tier={{ tier: 'estimated', detail: loc('against the baseline', 'в сравнении с базой', 'מול קו הבסיס') }}
          >
            <div className={styles.thinkingStack}>
              {running && (
                <>
                  <div className={styles.decisionActions}>
                    <span className={styles.honestyNote} role="status">{progressLabel}</span>
                    <Button variant="secondary" onClick={() => check.stop()}>
                      {loc('Stop', 'Остановить', 'עצור')}
                    </Button>
                  </div>
                  <ProgressBar
                    fraction={state.total > 0 ? state.done / state.total : null}
                    label={loc('Hands checked', 'Проверено раздач', 'ידיים שנבדקו')}
                  />
                </>
              )}
              {state.findings.length > 0 && (
                <ul className={styles.findings}>
                  {state.findings.slice(0, SHOWN_FINDINGS).map((finding) => (
                    <li key={finding.objectId}>
                      <bdi dir="ltr" className={styles.findingCards}>
                        {finding.heroCards.map((c) => renderMiniCard(c))}
                        {finding.board.length > 0 && <span className={styles.findingBoard}>{finding.board.map((c) => renderMiniCard(c))}</span>}
                      </bdi>
                      <span>
                        <strong>
                          {formatStreetName(finding.street)}: {formatActionWord(finding.played)}
                        </strong>{' '}
                        {findingText(finding)}
                      </span>
                      <Button variant="secondary" onClick={() => open(finding)}>
                        {loc('Open the decision', 'Открыть решение', 'פתח את ההחלטה')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {!running && (
                <p className={styles.honestyNote}>
                  {state.findings.length === 0 && state.checkedDecisions > 0
                    ? loc('Nothing stood out. ', 'Ничего заметного. ', 'שום דבר לא בלט. ')
                    : ''}
                  {loc(
                    `Hands checked: ${state.done}. Decisions compared: ${state.checkedDecisions}. Not compared: ${state.uncheckedDecisions}.`,
                    `Проверено раздач: ${state.done}. Решений сравнено: ${state.checkedDecisions}. Без сравнения: ${state.uncheckedDecisions}.`,
                    `ידיים שנבדקו: ${state.done}. החלטות שהושוו: ${state.checkedDecisions}. ללא השוואה: ${state.uncheckedDecisions}.`,
                  )}{' '}
                  {state.needsDesktop
                    ? loc(
                        'Flop, turn and river decisions need the desktop app.',
                        'Для решений на флопе, тёрне и ривере нужно приложение для компьютера.',
                        'להחלטות בפלופ, בטרן ובריבר נדרשת אפליקציית שולחן העבודה.',
                      )
                    : ''}
                </p>
              )}
            </div>
          </Panel>
        )}

        <SavedLibraryView store={store} onOpenInEquity={onOpenInEquity} />
      </section>
    </>
  );
}
