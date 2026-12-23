import { useState } from 'preact/hooks';
import {
  getSharedPlayableSolverTableStore,
  getTodayDateKey,
  loadPokerdleStats,
  PLAYABLE_TABLE_SCENARIOS,
  type TrainingStore,
} from '../../../domain/training';
import { PREFLOP_MATRIX_RANKS } from '../../../engine-api';
import { loc, t } from '../../../i18n';
import { SegmentedControl } from '../../kit/choice/Choice';
import { ModeArt } from '../../kit/mode-tile/ModeArt';
import { ModeTile } from '../../kit/mode-tile/ModeTile';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { PAINT_SPOTS } from './RangePaintTrainerView';
import styles from './PlayHub.module.css';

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

function TileArt({ id }: { readonly id: ArtId }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 7, strokeLinecap: 'round' } as const;
  const solid = { fill: 'currentColor' } as const;
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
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

const STYLES = ['balanced', 'loose_aggressive', 'tight_aggressive'] as const;

function Chart() {
  const chart = PAINT_SPOTS[0]!.loadBaseline();
  return (
    <span className={styles.matrix} dir="ltr">
      {PREFLOP_MATRIX_RANKS.map((a, r) =>
        PREFLOP_MATRIX_RANKS.map((b, c) => {
          const name = r === c ? `${a}${b}` : r < c ? `${a}${b}s` : `${b}${a}o`;
          return <span key={name} className={cx(styles.cell, chart.has(name) && styles.cellOn)} />;
        }),
      )}
    </span>
  );
}

export function TrainingHubView({ store }: TrainingHubViewProps) {
  const [opponent, setOpponent] = useState<(typeof STYLES)[number]>('balanced');
  const board = PLAYABLE_TABLE_SCENARIOS[0]!;
  const gaps = store.leakLabTargetsSignal.value.length;
  const played = loadPokerdleStats().lastDailyDateKey === getTodayDateKey();

  return (
    <div className={styles.hub} data-tour="play-lobby">
      <ModeTile
        className={styles.lead}
        icon={<TileArt id="duel" />}
        title={t('training.hub.seat.duelTitle')}
        sub={loc('Ten hands, preflop to showdown.', 'Десять раздач до вскрытия.', 'עשר ידיים עד לחשיפה.')}
        onOpen={() => {
          void store.startHeadsUpDuel(undefined, opponent);
        }}
        visual={
          <span className={styles.cards} dir="ltr">
            <PlayingCard card="As" size="standard" />
            <PlayingCard card="Kh" size="standard" />
          </span>
        }
      >
        <SegmentedControl<(typeof STYLES)[number]>
          ariaLabel={t('training.duel.style.label')}
          value={opponent}
          onChange={setOpponent}
          options={STYLES.map((id) => ({ value: id, label: t(`training.duel.style.${id}`) }))}
        />
      </ModeTile>
      <ModeTile
        className={styles.lead}
        icon={<TileArt id="orbit" />}
        title={loc('6-max table', 'Стол 6-макс', 'שולחן 6-מקס')}
        sub={loc('A full orbit against five players.', 'Полный круг против пяти игроков.', 'סיבוב שלם מול חמישה שחקנים.')}
        onOpen={() => store.setActiveView('orbit')}
        art={<ModeArt id="seats" />}
      />
      <ModeTile
        className={styles.lead}
        icon={<TileArt id="boss" />}
        title={loc('Boss rush', 'Boss Rush', 'Boss Rush')}
        sub={loc('Five opponents, one after another.', 'Пять соперников по очереди.', 'חמישה יריבים בזה אחר זה.')}
        onOpen={() => store.setActiveView('boss_rush')}
        art={<ModeArt id="ladder" />}
      />

      <ModeTile
        icon={<TileArt id="table" />}
        title={t('training.rail.solverTable')}
        sub={loc('One solved decision at a time.', 'По одному решённому споту.', 'החלטה פתורה אחת בכל פעם.')}
        onOpen={() => {
          getSharedPlayableSolverTableStore().selectScenario(board.id);
          store.setActiveView('solver_table');
        }}
        visual={
          <span className={styles.cards} dir="ltr">
            {board.board.map((c) => (
              <PlayingCard key={c} card={c} size="mini" />
            ))}
          </span>
        }
      />
      <ModeTile
        icon={<TileArt id="drill" />}
        title={t('training.hub.seat.drillTitle')}
        sub={loc('Quick preflop decisions.', 'Быстрые решения префлоп.', 'החלטות פריפלופ מהירות.')}
        onOpen={() => {
          void store.openQuickDrill();
        }}
        art={<ModeArt id="stack" />}
      />
      <ModeTile
        icon={<TileArt id="paint" />}
        title={loc('Paint the matrix', 'Рисование диапазонов', 'צביעת מטריצה')}
        sub={loc('Draw a range from memory.', 'Нарисуйте диапазон по памяти.', 'ציירו טווח מהזיכרון.')}
        onOpen={() => store.setActiveView('range_paint')}
        visual={<Chart />}
      />
      <ModeTile
        icon={<TileArt id="reading" />}
        title={loc('Hand reading', 'Чтение рук', 'קריאת ידיים')}
        sub={loc('Narrow their range street by street.', 'Сужайте диапазон по стритам.', 'צמצמו טווח מרחוב לרחוב.')}
        onOpen={() => store.setActiveView('hand_reading')}
        art={<ModeArt id="funnel" />}
      />

      <ModeTile
        icon={<TileArt id="gauntlet" />}
        title={loc('Gauntlet', 'Испытание', 'אתגר')}
        sub={loc('Five timed spots to send a friend.', 'Пять спотов на время, для друга.', 'חמישה ספוטים מתוזמנים לחבר.')}
        onOpen={() => store.setActiveView('gauntlet')}
        art={<ModeArt id="trail" />}
      />
      <ModeTile
        icon={<TileArt id="leak" />}
        title={loc('Leak lab', 'Лаборатория пробелов', 'מעבדת פערים')}
        sub={
          gaps > 0
            ? loc(`${gaps} gaps from your plan.`, `Пробелов по плану: ${gaps}.`, `${gaps} פערים מהתוכנית.`)
            : loc('Set a spot in your plan first.', 'Сначала задайте спот в плане.', 'קודם הגדירו ספוט בתוכנית.')
        }
        onOpen={() => store.setActiveView('leak_lab')}
        art={<ModeArt id="bars" />}
      />
      <ModeTile
        icon={<TileArt id="sandbox" />}
        title={t('training.rail.sandbox')}
        sub={loc('Set the board, pot and stacks.', 'Задайте доску, банк и стеки.', 'הגדירו לוח, קופה וערימות.')}
        onOpen={() => store.setActiveView('sandbox')}
        art={<ModeArt id="sliders" />}
      />
      <ModeTile
        icon={<TileArt id="daily" />}
        title="Daily Pokerdle"
        sub={
          played
            ? loc('Done for today.', 'На сегодня решено.', 'הושלם להיום.')
            : loc("Today's puzzle is waiting.", 'Сегодняшняя задача ждёт.', 'החידה של היום מחכה.')
        }
        onOpen={() => store.setActiveView('pokerdle')}
        art={<ModeArt id="tiles" />}
      />
    </div>
  );
}
