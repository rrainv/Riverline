import { isTauriDesktop } from '../../../domain/desktop/desktopBridge';
import { SPOT_COLLECTIONS } from '../../../engine-api';
import type { TrainingStore } from '../../../domain/training';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton } from '../../kit/choice/Choice';
import styles from './TrainingRoom.module.css';

interface TrainingHubViewProps {
  readonly store: TrainingStore;
}

export function TrainingHubView({ store }: TrainingHubViewProps) {
  const week = store.thisWeekStatsSignal.value;
  const topLeak = store.leakLabTargetsSignal.value[0] ?? null;

  const handleCardSpotlight = (e: PointerEvent) => {
    const target = (e.target as HTMLElement | null)?.closest(
      `.${styles.lobbyHeroCard}, .${styles.lobbyModeCard}, .${styles.lobbyModeCardBtn}`,
    ) as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty('--px', `${Math.round(e.clientX - rect.left)}px`);
    target.style.setProperty('--py', `${Math.round(e.clientY - rect.top)}px`);
  };

  return (
    <div className={styles.lobbyWrap} onPointerMove={handleCardSpotlight}>
      {/* Slim Top Stats Strip */}
      <div className={styles.lobbyStatsBar}>
        <div className={styles.lobbyStatsLeft}>
          <span className={styles.lobbyEyebrow}>{t('training.hub.weekHeading')}</span>
          <span className={styles.lobbyStatPill}>
            <PokerNotation>{formatNumber(week.sessionsCount)}</PokerNotation>
            <span>{t('training.hub.weekSessions')}</span>
          </span>
          <span className={styles.lobbyStatPill}>
            <PokerNotation>{formatNumber(week.spotsCount)}</PokerNotation>
            <span>{t('training.hub.weekSpots')}</span>
          </span>
          <span className={styles.lobbyStatPill}>
            <PokerNotation>{`${week.netDuelBb > 0 ? '+' : ''}${week.netDuelBb.toFixed(1)} bb`}</PokerNotation>
            <span>{t('training.hub.weekDuelNet')}</span>
          </span>
        </div>
        {topLeak && (
          <Button
            variant="secondary"
            onClick={() => {
              void store.openLeakLab(topLeak);
            }}
          >
            {`${loc('Drill top leak', 'Тренировать главный лик', 'תרגל דליפה ראשית')} · ${topLeak.position}`}
          </Button>
        )}
      </div>

      {/* Guided Study Routines (#24) */}
      <div className={styles.lobbyStatsBar}>
        <div className={styles.lobbyStatsLeft}>
          <span className={styles.lobbyEyebrow}>
            {loc('Study routines', 'Учебные рутины', 'שגרות אימון')}
          </span>
          <Button
            variant="secondary"
            onClick={() => store.setActiveView('gauntlet')}
          >
            {loc('5-min warm-up · 5 spots', 'Разминка 5 мин · 5 спотов', 'חימום 5 דק׳ · 5 ספוטים')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => store.setActiveView('solver_table')}
          >
            {loc('15-min deep dive · Solver table', 'Глубокий разбор 15 мин', 'צלילה 15 דק׳ · שולחן סולבר')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              store.setActiveView('duel');
              void store.startHeadsUpDuel();
            }}
          >
            {loc('Heads-up focus · 10-hand duel', 'Фокус HU · 10 раздач', 'מיקוד HU · דו-קרב 10 ידיים')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => store.setActiveView('range_paint')}
          >
            {loc('Paint-the-matrix · Range memory', 'Рисование диапазонов · 13×13', 'צביעת מטריצה · זיכרון טווחים')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => store.setActiveView('boss_rush')}
          >
            {loc('Boss Rush · 5-stage campaign', 'Boss Rush · Кампания', 'Boss Rush · קמפיין 5 שלבים')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => store.setActiveView('pokerdle')}
          >
            {loc('Daily Pokerdle · 5-card puzzle', 'Pokerdle · Загадка дня', 'Pokerdle · חידה יומית')}
          </Button>
        </div>
      </div>

      {/* 2 Flagship Visual Hero Cards */}
      <div className={styles.lobbyHeroGrid} data-tour="play-lobby">
        <div className={`${styles.lobbyHeroCard} ${styles.lobbyHeroCardAccent}`}>
          <svg className={styles.lobbyCardWatermark} viewBox="0 0 180 80" aria-hidden="true">
            <rect x="16" y="14" width="148" height="54" rx="27" fill="none" stroke="currentColor" strokeWidth="2.2" />
            <rect x="73" y="27" width="15" height="22" rx="2.5" fill="currentColor" fillOpacity="0.82" stroke="currentColor" strokeWidth="1.2" />
            <rect x="92" y="27" width="15" height="22" rx="2.5" fill="currentColor" fillOpacity="0.58" stroke="currentColor" strokeWidth="1.2" />
          </svg>
          <div className={styles.lobbyCardHeader}>
            <span className={styles.lobbyEyebrow}>
              {loc('Flagship · Live DCFR', 'Флагман · Живой DCFR', 'ספינת דגל · DCFR חי')}
            </span>
            <h2 className={styles.lobbyHeroTitle}>{t('training.rail.solverTable')}</h2>
            <p className={styles.lobbyHeroBody}>
              {isTauriDesktop()
                ? loc(
                    'Play live postflop spots directly against our native multi-threaded solver with instant EV feedback.',
                    'Играйте постфлоп-споты напрямую против многопоточного нативного солвера с мгновенной оценкой EV.',
                    'שחק ספוטים חיים בפוסטפלופ ישירות מול הפותר המקומי המהיר שלנו עם משוב EV מיידי.',
                  )
                : loc(
                    'Play live postflop spots directly against our in-browser solver worker with instant EV feedback.',
                    'Играйте постфлоп-споты напрямую против встроенного браузерного солвера с мгновенной оценкой EV.',
                    'שחק ספוטים חיים בפוסטפלופ ישירות מול הפותר המובנה בדפדפן עם משוב EV מיידי.',
                  )}
            </p>
          </div>
          <div className={styles.lobbyCardFooter}>
            <Button
              variant="primary"
              onClick={() => {
                store.setActiveView('solver_table');
              }}
            >
              {loc('Deal a live hand', 'Раздать руку', 'חלק יד חיה')}
            </Button>
          </div>
        </div>

        <div className={styles.lobbyHeroCard}>
          <svg className={styles.lobbyCardWatermark} viewBox="0 0 180 80" aria-hidden="true">
            <circle cx="132" cy="40" r="24" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="132" cy="40" r="9" fill="currentColor" opacity="0.45" />
          </svg>
          <div className={styles.lobbyCardHeader}>
            <span className={styles.lobbyEyebrow}>{t('rail.group.opponents')}</span>
            <h2 className={styles.lobbyHeroTitle}>{t('training.hub.seat.duelTitle')}</h2>
            <p className={styles.lobbyHeroBody}>
              {loc(
                '10-hand paced heads-up match against Astra (only sees her own cards) with biggest-pot GTO review.',
                'Матч из 10 раздач один на один против Astra (видит только свои карты) с GTO-разбором крупнейшего банка.',
                'משחק ראש בראש בן 10 ידיים מול Astra (רואה רק את הקלפים שלה) עם סקירת GTO לקופה הגדולה.',
              )}
            </p>
          </div>
          <div className={styles.lobbyDuelControls}>
            <div className={styles.filterGroup}>
              {(
                [
                  ['balanced', 'training.duel.style.balanced'],
                  ['loose_aggressive', 'training.duel.style.loose_aggressive'],
                  ['tight_aggressive', 'training.duel.style.tight_aggressive'],
                ] as const
              ).map(([styleId, key]) => (
                <ChipButton
                  key={styleId}
                  selected={false}
                  onToggle={() => {
                    void store.startHeadsUpDuel(undefined, styleId);
                  }}
                >
                  {t(key)}
                </ChipButton>
              ))}
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                void store.startHeadsUpDuel();
              }}
            >
              {loc('Start 10-hand duel', 'Начать дуэль (10 рук)', 'התחל דו-קרב (10 ידיים)')}
            </Button>
          </div>
        </div>
      </div>

      {/* 3x2 Visual Mode Grid */}
      <div className={styles.lobbyModesGrid}>
        <div className={styles.lobbyModeCard}>
          <button
            type="button"
            className={styles.lobbyModeMainBtn}
            onClick={() => {
              void store.openQuickDrill();
            }}
          >
            <span className={styles.lobbyIconBox} aria-hidden="true">
              <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
                <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M8 5v3.2l2.2 1.3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </span>
            <span className={styles.lobbyModeText}>
              <span className={styles.lobbyModeTitle}>{t('training.hub.seat.drillTitle')}</span>
              <span className={styles.lobbyModeSub}>{t('training.hub.seat.drillSub')}</span>
            </span>
          </button>
          <div className={styles.lobbyPackChips}>
            {SPOT_COLLECTIONS.map((pack) => (
              <button
                key={pack.id}
                type="button"
                className={styles.lobbyPackChip}
                onClick={() => {
                  void store.startSpotCollection(pack.id);
                }}
              >
                {t(`training.pack.${pack.id}`)}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className={styles.lobbyModeCardBtn}
          onClick={() => {
            store.setActiveView('gauntlet');
          }}
        >
          <span className={styles.lobbyIconBox} aria-hidden="true">
            <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
              <path d="M9 2L3.5 9h4.2L7 14l5.5-7H8.3L9 2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          </span>
          <span className={styles.lobbyModeText}>
            <span className={styles.lobbyModeTitle}>{t('training.rail.gauntlet')}</span>
            <span className={styles.lobbyModeSub}>
              {loc(
                'Timed 5-spot challenge with shareable RLG1 friend codes.',
                'Тест на 5 спотов на время с кодами вызова RLG1 для друзей.',
                'אתגר 5 ספוטים מתוזמן עם קודי RLG1 לשיתוף עם חברים.',
              )}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={styles.lobbyModeCardBtn}
          onClick={() => {
            store.setActiveView('orbit');
          }}
        >
          <span className={styles.lobbyIconBox} aria-hidden="true">
            <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
              <rect x="2" y="4" width="12" height="8" rx="4" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="5.5" cy="8" r="1" fill="currentColor" />
              <circle cx="10.5" cy="8" r="1" fill="currentColor" />
            </svg>
          </span>
          <span className={styles.lobbyModeText}>
            <span className={styles.lobbyModeTitle}>{t('training.hub.orbitBtn')}</span>
            <span className={styles.lobbyModeSub}>
              {loc(
                'Play a full 6-handed table orbit against realistic pool profiles.',
                'Сыграйте полный круг за 6-макс столом против реалистичных профилей поля.',
                'שחק סיבוב מלא בשולחן 6-מקס מול פרופילים מציאותיים.',
              )}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={styles.lobbyModeCardBtn}
          onClick={() => {
            void store.openLeakLab();
          }}
        >
          <span className={styles.lobbyIconBox} aria-hidden="true">
            <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
              <path d="M2.5 12.5V8.5M6.2 12.5V5.5M9.8 12.5V7M13.5 12.5V3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
          <span className={styles.lobbyModeText}>
            <span className={styles.lobbyModeTitle}>{t('training.hub.seat.leakTitle')}</span>
            <span className={styles.lobbyModeSub}>{t('training.hub.seat.leakSub')}</span>
          </span>
        </button>

        <button
          type="button"
          className={styles.lobbyModeCardBtn}
          onClick={() => {
            store.setActiveView('sandbox');
          }}
        >
          <span className={styles.lobbyIconBox} aria-hidden="true">
            <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
              <rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M5.5 8h5M8 5.5v5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </span>
          <span className={styles.lobbyModeText}>
            <span className={styles.lobbyModeTitle}>{t('training.rail.sandbox')}</span>
            <span className={styles.lobbyModeSub}>
              {loc(
                'Rehearse any custom board, pot, and stack depth interactively.',
                'Отрабатывайте любой борд, банк и глубину стека в интерактивной песочнице.',
                'תרגל כל בורד, קופה ועומק ערימה באופן אינטראקטיבי.',
              )}
            </span>
          </span>
        </button>

        <div className={styles.lobbyModeCard}>
          <button
            type="button"
            className={styles.lobbyModeMainBtn}
            onClick={() => {
              store.setActiveView('hand_reading');
            }}
          >
            <span className={styles.lobbyIconBox} aria-hidden="true">
              <svg viewBox="0 0 16 16" className={styles.lobbyIcon}>
                <path d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4z" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="8" cy="8" r="1.6" fill="currentColor" />
              </svg>
            </span>
            <span className={styles.lobbyModeText}>
              <span className={styles.lobbyModeTitle}>{t('training.handReading.heading')}</span>
              <span className={styles.lobbyModeSub}>
                {loc(
                  'Narrow villain ranges street by street or drill limped pots.',
                  'Сужайте диапазон оппонента по стритам или тренируйте лимп-поты.',
                  'צמצם טווחי יריב מרחוב לרחוב או תרגל קופות לימפ.',
                )}
              </span>
            </span>
          </button>
          <div className={styles.lobbyPackChips}>
            <button
              type="button"
              className={styles.lobbyPackChip}
              onClick={() => {
                store.openLimpLab();
              }}
            >
              {t('training.hub.limpLabBtn')}
            </button>
            <button
              type="button"
              className={styles.lobbyPackChip}
              onClick={() => {
                void store.startPreGameWarmUp();
              }}
            >
              {t('training.hub.warmUpBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
