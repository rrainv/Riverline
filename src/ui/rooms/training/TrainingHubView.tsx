import type { ComponentChildren } from 'preact';
import { isTauriDesktop } from '../../../domain/desktop/desktopBridge';
import { SPOT_COLLECTIONS } from '../../../engine-api';
import {
  BOSS_RUSH_STAGES,
  getSharedPlayableSolverTableStore,
  getTodayDateKey,
  loadPokerdleStats,
  ORBIT_BOTS,
  pendingSandboxPresetSignal,
  SANDBOX_PRESETS,
  PLAYABLE_TABLE_SCENARIOS,
  type TrainingStore,
} from '../../../domain/training';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import type { MessageKey } from '../../../i18n/types';
import { Button } from '../../kit/button/Button';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { openPaintSpot, PAINT_SPOTS } from './RangePaintTrainerView';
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

interface TileRow {
  readonly id: string;
  readonly name: ComponentChildren;
  readonly detail?: ComponentChildren;
  readonly onOpen?: () => void;
}

/** What a mode holds, named: each line is a way straight into it, or a fact about it. */
function TileRows({ rows, columns }: { readonly rows: readonly TileRow[]; readonly columns?: boolean }) {
  return (
    <ul className={cx(styles.tileRows, columns && styles.tileColumns)}>
      {rows.map((row) => {
        const body = (
          <>
            <span className={styles.rowName}>{row.name}</span>
            {row.detail !== undefined && <span className={styles.rowDetail}>{row.detail}</span>}
          </>
        );
        return (
          <li key={row.id}>
            {row.onOpen ? (
              <button type="button" className={cx(styles.row, styles.rowButton)} onClick={row.onOpen}>
                {body}
              </button>
            ) : (
              <span className={styles.row}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** One mode. The title button covers the tile; rows sit above it, never inside it. */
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
      {children}
    </div>
  );
}

export function TrainingHubView({ store }: TrainingHubViewProps) {
  const leaks = store.leakLabTargetsSignal.value.slice(0, 3);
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

  const record = loadPokerdleStats();
  const playedToday = record.lastDailyDateKey === getTodayDateKey();
  const styleName = (id: 'balanced' | 'loose_aggressive' | 'tight_aggressive') => t(`training.duel.style.${id}`);
  const openSandbox = (presetId: string) => {
    pendingSandboxPresetSignal.value = presetId;
    store.setActiveView('sandbox');
  };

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
        <TileRows
          columns
          rows={(
            [
              ['balanced', loc('Mixes value and bluffs', 'Сочетает вэлью и блефы', 'משלב ערך ובלופים')],
              ['loose_aggressive', loc('Raises and barrels wide', 'Часто повышает и давит', 'מעלה ולוחץ בתדירות גבוהה')],
              ['tight_aggressive', loc('Folds more, bets strong', 'Чаще пасует, ставит сильное', 'מקפל יותר, מהמר חזק')],
            ] as const
          ).map(([id, detail]) => ({
            id,
            name: styleName(id),
            detail,
            onOpen: () => {
              void store.startHeadsUpDuel(undefined, id);
            },
          }))}
        />
      </Tile>

      <Tile
        art="drill"
        title={t('training.hub.seat.drillTitle')}
        sub={t('training.hub.seat.drillSub')}
        onOpen={() => {
          void store.openQuickDrill();
        }}
      >
        <TileRows
          columns
          rows={SPOT_COLLECTIONS.map((pack) => ({
            id: pack.id,
            name: t(`training.pack.${pack.id}`),
            onOpen: () => {
              void store.startSpotCollection(pack.id);
            },
          }))}
        />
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
      >
        <TileRows
          rows={[
            { id: 'push', name: loc('Push or fold', 'Пуш или фолд', 'אול אין או קיפול') },
            { id: 'icm', name: loc('Tournament bubble', 'Баббл турнира', 'באבל בטורניר') },
            { id: 'odds', name: loc('Pot odds', 'Шансы банка', 'סיכויי קופה') },
            { id: 'cbet', name: loc('Flop bet', 'Ставка на флопе', 'הימור בפלופ') },
            { id: 'catch', name: loc('River call', 'Колл на ривере', 'השוואה בריבר') },
          ]}
          columns
        />
      </Tile>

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
      >
        <TileRows
          columns
          rows={ORBIT_BOTS.map((bot) => ({ id: bot.playerId, name: bot.name, detail: styleName(bot.style) }))}
        />
      </Tile>
      <Tile
        art="leak"
        title={t('training.hub.seat.leakTitle')}
        sub={t('training.hub.seat.leakSub')}
        onOpen={() => {
          void store.openLeakLab();
        }}
      >
        {leaks.length > 0 ? (
          <TileRows
            rows={leaks.map((leak) => ({
              id: leak.key,
              name: <PokerNotation>{leak.position}</PokerNotation>,
              detail: t(`strategy.family.${leak.familyId}`),
              onOpen: () => {
                void store.openLeakLab(leak);
              },
            }))}
          />
        ) : (
          <p className={styles.tileNote}>
            {loc(
              'No gaps to drill yet. Set a spot in your plan and they show here.',
              'Пока нечего тренировать. Задайте спот в плане, и пробелы появятся здесь.',
              'אין עדיין פערים לתרגול. הגדירו ספוט בתוכנית והם יופיעו כאן.',
            )}
          </p>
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
      >
        <TileRows
          columns
          rows={SANDBOX_PRESETS.map((preset) => ({
            id: preset.id,
            name: <PokerNotation>{preset.label}</PokerNotation>,
            onOpen: () => openSandbox(preset.id),
          }))}
        />
      </Tile>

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
        <TileRows
          rows={[
            { id: 'limp', name: t('training.hub.limpLabBtn'), onOpen: () => store.openLimpLab() },
            {
              id: 'warm',
              name: t('training.hub.warmUpBtn'),
              onOpen: () => {
                void store.startPreGameWarmUp();
              },
            },
          ]}
        />
      </Tile>

      <Tile
        art="paint"
        title={loc('Paint the matrix', 'Рисование диапазонов', 'צביעת מטריצה')}
        sub={loc('Draw a range from memory.', 'Нарисуйте диапазон по памяти.', 'ציירו טווח מהזיכרון.')}
        onOpen={() => store.setActiveView('range_paint')}
      >
        <TileRows
          columns
          rows={PAINT_SPOTS.map((spot) => ({
            id: spot.id,
            name: <PokerNotation>{spot.label()}</PokerNotation>,
            onOpen: () => {
              openPaintSpot(spot.id);
              store.setActiveView('range_paint');
            },
          }))}
        />
      </Tile>

      <Tile
        art="boss"
        title={loc('Boss Rush', 'Boss Rush', 'Boss Rush')}
        sub={loc('Beat the opponents one after another.', 'Обыграйте соперников по очереди.', 'נצחו את היריבים בזה אחר זה.')}
        onOpen={() => store.setActiveView('boss_rush')}
      >
        <TileRows
          rows={BOSS_RUSH_STAGES.map((boss) => ({
            id: boss.id,
            name: boss.name,
            detail: styleName(boss.botStyle),
          }))}
        />
      </Tile>

      <Tile
        art="daily"
        title={loc('Daily Pokerdle', 'Pokerdle дня', 'Pokerdle יומי')}
        sub={loc('One puzzle hand a day.', 'Одна раздача-головоломка в день.', 'יד חידה אחת ביום.')}
        onOpen={() => store.setActiveView('pokerdle')}
      >
        <TileRows
          rows={[
            {
              id: 'today',
              name: loc('Today', 'Сегодня', 'היום'),
              detail: playedToday
                ? loc('Done', 'Решено', 'הושלם')
                : loc('Not played', 'Не сыграно', 'לא שוחק'),
            },
            { id: 'played', name: loc('Played', 'Сыграно', 'שוחקו'), detail: formatNumber(record.played) },
            { id: 'won', name: loc('Solved', 'Разгадано', 'נפתרו'), detail: formatNumber(record.won) },
          ]}
        />
      </Tile>
    </div>
  );
}
