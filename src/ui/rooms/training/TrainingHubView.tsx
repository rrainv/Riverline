import type { ComponentChildren } from 'preact';
import { isTauriDesktop } from '../../../domain/desktop/desktopBridge';
import { SPOT_COLLECTIONS } from '../../../engine-api';
import {
  getSharedPlayableSolverTableStore,
  PLAYABLE_TABLE_SCENARIOS,
  type TrainingStore,
} from '../../../domain/training';
import { loc, t } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { Button } from '../../kit/button/Button';
import { ChipButton } from '../../kit/choice/Choice';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import styles from './TrainingRoom.module.css';

interface TrainingHubViewProps {
  readonly store: TrainingStore;
}

type ArtId =
  | 'table'
  | 'duel'
  | 'drill'
  | 'gauntlet'
  | 'orbit'
  | 'leak'
  | 'sandbox'
  | 'reading'
  | 'paint'
  | 'boss'
  | 'daily';

/** A large drawing behind each mode, in the tile's own colour. */
function TileArt({ id }: { readonly id: ArtId }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' } as const;
  const solid = { fill: 'currentColor' } as const;
  return (
    <svg viewBox="0 0 100 100" className={styles.tileArt} aria-hidden="true">
      {id === 'table' && (
        <>
          <rect x="6" y="28" width="88" height="46" rx="23" {...line} />
          <rect x="16" y="37" width="68" height="28" rx="14" {...line} opacity="0.5" />
          <circle cx="50" cy="16" r="6" {...solid} />
          <circle cx="50" cy="87" r="6" {...solid} />
        </>
      )}
      {id === 'duel' && (
        <>
          <rect x="16" y="24" width="32" height="48" rx="5" transform="rotate(-12 32 48)" {...line} />
          <rect x="52" y="24" width="32" height="48" rx="5" transform="rotate(12 68 48)" {...solid} opacity="0.55" />
        </>
      )}
      {id === 'drill' && (
        <>
          <circle cx="50" cy="55" r="34" {...line} />
          <path d="M50 34v21l15 9M42 10h16M50 10v11" {...line} />
        </>
      )}
      {id === 'gauntlet' && <path d="M58 6 22 56h24l-6 38 40-54H54z" {...solid} opacity="0.7" />}
      {id === 'orbit' && (
        <>
          <ellipse cx="50" cy="50" rx="36" ry="24" {...line} />
          {[[50, 14], [86, 32], [86, 68], [50, 86], [14, 68], [14, 32]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="7" {...solid} />
          ))}
        </>
      )}
      {id === 'leak' && (
        <>
          <rect x="12" y="56" width="14" height="32" rx="3" {...solid} opacity="0.4" />
          <rect x="34" y="36" width="14" height="52" rx="3" {...solid} opacity="0.6" />
          <rect x="56" y="64" width="14" height="24" rx="3" {...solid} opacity="0.4" />
          <rect x="78" y="14" width="14" height="74" rx="3" {...solid} />
        </>
      )}
      {id === 'sandbox' && (
        <>
          <path d="M12 26h76M12 52h76M12 78h76" {...line} />
          <circle cx="34" cy="26" r="9" {...solid} />
          <circle cx="68" cy="52" r="9" {...solid} />
          <circle cx="46" cy="78" r="9" {...solid} />
        </>
      )}
      {id === 'reading' && (
        <>
          <path d="M6 50s16-28 44-28 44 28 44 28-16 28-44 28S6 50 6 50z" {...line} />
          <circle cx="50" cy="50" r="14" {...solid} />
        </>
      )}
      {id === 'paint' &&
        [0, 1, 2, 3, 4].flatMap((row) =>
          [0, 1, 2, 3, 4].map((col) => (
            <rect
              key={`${row}-${col}`}
              x={8 + col * 17}
              y={8 + row * 17}
              width="14"
              height="14"
              rx="3"
              {...solid}
              opacity={row + col < 3 ? 1 : row + col < 5 ? 0.6 : 0.25}
            />
          )),
        )}
      {id === 'boss' && (
        <>
          <path d="M14 70 10 28l22 18 18-30 18 30 22-18-4 42z" {...solid} opacity="0.7" />
          <path d="M16 84h68" {...line} />
        </>
      )}
      {id === 'daily' &&
        [0, 1, 2].flatMap((row) =>
          [0, 1, 2, 3].map((col) => (
            <rect
              key={`${row}-${col}`}
              x={8 + col * 22}
              y={20 + row * 22}
              width="18"
              height="18"
              rx="3"
              {...((row + col) % 3 === 0 ? solid : line)}
            />
          )),
        )}
    </svg>
  );
}

/** One mode. The title button covers the tile; chips sit above it, never inside it. */
function Tile({
  art,
  title,
  sub,
  onOpen,
  wide,
  children,
}: {
  readonly art: ArtId;
  readonly title: string;
  readonly sub: string;
  readonly onOpen: () => void;
  readonly wide?: boolean;
  readonly children?: ComponentChildren;
}) {
  return (
    <div className={cx(styles.tile, styles[`tile_${art}`], wide && styles.tileWide)}>
      <TileArt id={art} />
      <button type="button" className={styles.tileHit} onClick={onOpen}>
        <span className={styles.tileTitle}>{title}</span>
        <span className={styles.tileSub}>{sub}</span>
      </button>
      {children && <div className={styles.tileChips}>{children}</div>}
    </div>
  );
}

export function TrainingHubView({ store }: TrainingHubViewProps) {
  const topLeak = store.leakLabTargetsSignal.value[0] ?? null;
  const solverSub = isTauriDesktop()
    ? loc(
        'Play live postflop spots against the native solver, with value feedback.',
        'Играйте постфлоп-споты против нативного солвера с оценкой ценности.',
        'שחקו ספוטים בפוסטפלופ מול הסולבר המקומי, עם משוב שווי.',
      )
    : loc(
        'Play live postflop spots against the in-browser solver, with value feedback.',
        'Играйте постфлоп-споты против солвера в браузере с оценкой ценности.',
        'שחקו ספוטים בפוסטפלופ מול הסולבר בדפדפן, עם משוב שווי.',
      );

  return (
    <div className={styles.bento} data-tour="play-lobby">
      <div className={cx(styles.tile, styles.tile_table, styles.tileHero)}>
        <TileArt id="table" />
        <div className={styles.heroHead}>
          <h2 className={styles.heroTitle}>{t('training.rail.solverTable')}</h2>
          <p className={styles.tileSub}>{solverSub}</p>
        </div>
        <ul className={styles.boardList} aria-label={t('training.hub.boards')}>
          {PLAYABLE_TABLE_SCENARIOS.map((scenario) => (
            <li key={scenario.id}>
              <button
                type="button"
                className={styles.boardItem}
                onClick={() => {
                  getSharedPlayableSolverTableStore().selectScenario(scenario.id);
                  store.setActiveView('solver_table');
                }}
              >
                <span className={styles.boardName}>{t(scenario.labelKey as MessageKey)}</span>
                <span className={styles.boardCards} dir="ltr">
                  {scenario.board.map((card) => (
                    <PlayingCard key={card} card={card} size="mini" />
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.heroFoot}>
          <Button variant="primary" onClick={() => store.setActiveView('solver_table')}>
            {loc('Deal a live hand', 'Раздать руку', 'חלק יד חיה')}
          </Button>
        </div>
      </div>

      <Tile
        art="duel"
        wide
        title={t('training.hub.seat.duelTitle')}
        sub={loc(
                '10-hand paced heads-up match against Astra (she only sees her own cards), with a solver review of the biggest pot.',
                'Матч из 10 раздач один на один против Astra (видит только свои карты) с разбором крупнейшего банка солвером.',
                'משחק ראש בראש בן 10 ידיים מול Astra (רואה רק את הקלפים שלה), עם סקירת סולבר לקופה הגדולה.',
              )}
        onOpen={() => {
          void store.startHeadsUpDuel();
        }}
      >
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
      </Tile>

      <Tile
        art="drill"
        title={t('training.hub.seat.drillTitle')}
        sub={t('training.hub.seat.drillSub')}
        onOpen={() => {
          void store.openQuickDrill();
        }}
      >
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
      </Tile>

      <Tile
        art="gauntlet"
        title={t('training.rail.gauntlet')}
        sub={loc(
          'Five timed spots with a code to send a friend.',
          'Пять спотов на время с кодом для друга.',
          'חמישה ספוטים מתוזמנים עם קוד לשליחה לחבר.',
        )}
        onOpen={() => store.setActiveView('gauntlet')}
      />

      <Tile
        art="orbit"
        title={t('training.hub.orbitBtn')}
        sub={loc(
                'Play a full 6-handed table orbit against realistic pool profiles.',
                'Сыграйте полный круг за 6-макс столом против реалистичных профилей поля.',
                'שחק סיבוב מלא בשולחן 6-מקס מול פרופילים מציאותיים.',
              )}
        onOpen={() => {
          store.setActiveView('orbit');
        }}
      />
      <Tile
        art="leak"
        title={t('training.hub.seat.leakTitle')}
        sub={t('training.hub.seat.leakSub')}
        onOpen={() => {
          void store.openLeakLab();
        }}
      >
        {topLeak && (
          <button
            type="button"
            className={styles.lobbyPackChip}
            onClick={() => {
              void store.openLeakLab(topLeak);
            }}
          >
            {`${loc('Drill top leak', 'Тренировать главный лик', 'תרגל דליפה ראשית')} · ${topLeak.position}`}
          </button>
        )}
      </Tile>

      <Tile
        art="sandbox"
        title={t('training.rail.sandbox')}
        sub={loc(
          'Set any board, pot and stack, then play it.',
          'Задайте борд, банк и стек и сыграйте.',
          'קבעו בורד, קופה וערימה ושחקו.',
        )}
        onOpen={() => store.setActiveView('sandbox')}
      />

      <Tile
        art="reading"
        title={t('training.handReading.heading')}
        sub={loc(
          'Narrow their range street by street.',
          'Сужайте диапазон соперника по стритам.',
          'צמצמו את טווח היריב מרחוב לרחוב.',
        )}
        onOpen={() => store.setActiveView('hand_reading')}
      >
        <button type="button" className={styles.lobbyPackChip} onClick={() => store.openLimpLab()}>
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
      </Tile>

      <Tile
        art="paint"
        title={loc('Paint the matrix', 'Рисование диапазонов', 'צביעת מטריצה')}
        sub={loc('Draw a range from memory.', 'Нарисуйте диапазон по памяти.', 'ציירו טווח מהזיכרון.')}
        onOpen={() => store.setActiveView('range_paint')}
      />

      <Tile
        art="boss"
        title={loc('Boss Rush', 'Boss Rush', 'Boss Rush')}
        sub={loc('Beat the opponents one after another.', 'Обыграйте соперников по очереди.', 'נצחו את היריבים בזה אחר זה.')}
        onOpen={() => store.setActiveView('boss_rush')}
      />

      <Tile
        art="daily"
        title={loc('Daily Pokerdle', 'Pokerdle дня', 'Pokerdle יומי')}
        sub={loc('One puzzle hand a day.', 'Одна раздача-головоломка в день.', 'יד חידה אחת ביום.')}
        onOpen={() => store.setActiveView('pokerdle')}
      />
    </div>
  );
}
