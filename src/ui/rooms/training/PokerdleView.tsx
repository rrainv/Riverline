import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  buildPokerdleShareGrid,
  evaluatePokerdleGuess,
  generatePokerdlePuzzle,
  getTodayDateKey,
  loadPokerdleStats,
  POKERDLE_RANKS,
  POKERDLE_SUITS,
  recordPokerdleResult,
  type PokerdleCategory,
  type PokerdleGuessRow,
  type PokerdleSlotResult,
  type PokerdleStats,
} from '../../../domain/training/pokerdleStore';
import { loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './PokerdleView.module.css';
import room from './TrainingRoom.module.css';

const MAX_ATTEMPTS = 6;

function formatCategoryName(cat: PokerdleCategory): string {
  switch (cat) {
    case 'flush':
      return loc('Flush', 'Флеш', 'פלאש');
    case 'straight':
      return loc('Straight', 'Стрит', 'סטרייט');
    case 'full_house':
      return loc('Full House', 'Фулл-хаус', 'פול האוס');
    case 'two_pair':
      return loc('Two Pair', 'Две пары', 'שני זוגות');
    case 'trips':
      return loc('Three of a Kind', 'Сет / Трипс', 'שלישייה');
  }
}

type Mark = 'exact' | 'present' | 'rank' | 'suit' | 'miss';

const MARK_CLASS: Record<Mark, string | undefined> = {
  exact: styles.markExact,
  present: styles.markPresent,
  rank: styles.markRank,
  suit: styles.markSuit,
  miss: styles.markMiss,
};

function markOf(slot: PokerdleSlotResult): Mark {
  if (slot.status === 'exact' || slot.status === 'present') return slot.status;
  if (slot.status === 'rank_only') return 'rank';
  return slot.suitMatch ? 'suit' : 'miss';
}

function markName(mark: Mark): string {
  switch (mark) {
    case 'exact':
      return loc('Right', 'Верно', 'נכון');
    case 'present':
      return loc('Move', 'Не там', 'להזיז');
    case 'rank':
      return loc('Rank', 'Ранг', 'דרגה');
    case 'suit':
      return loc('Suit', 'Масть', 'צורה');
    case 'miss':
      return loc('No', 'Нет', 'לא');
  }
}

function markMeaning(mark: Mark): string {
  switch (mark) {
    case 'exact':
      return loc('This card, in this place.', 'Эта карта на этом месте.', 'הקלף הזה, במקום הזה.');
    case 'present':
      return loc('In the hand, in another place.', 'Есть в руке, но на другом месте.', 'ביד, אבל במקום אחר.');
    case 'rank':
      return loc('This rank, in another suit.', 'Такой ранг, но другой масти.', 'הדרגה הזו, בצורה אחרת.');
    case 'suit':
      return loc('Only the suit here is right.', 'Совпала только масть.', 'רק הצורה כאן נכונה.');
    case 'miss':
      return loc('Neither is right.', 'Ничего не совпало.', 'שום דבר לא תואם.');
  }
}

const MARKS: readonly Mark[] = ['exact', 'present', 'rank', 'suit', 'miss'];

export function PokerdleView({ onBack }: { readonly onBack?: () => void } = {}) {
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const [practiceCounter, setPracticeCounter] = useState(0);
  const isPractice = practiceCounter > 0;
  const puzzle = useMemo(
    () =>
      isPractice
        ? generatePokerdlePuzzle(`Practice #${practiceCounter}`, Date.now() + practiceCounter * 7919)
        : generatePokerdlePuzzle(todayKey),
    [isPractice, practiceCounter, todayKey],
  );

  const [rows, setRows] = useState<readonly PokerdleGuessRow[]>([]);
  const [draft, setDraft] = useState<readonly string[]>([]);
  const [stats, setStats] = useState<PokerdleStats>(() => loadPokerdleStats());
  const [copyMsg, setCopyMsg] = useState<string | null>(null);

  const won = rows.some((r) => r.results.every((s) => s.status === 'exact'));
  const lost = !won && rows.length >= MAX_ATTEMPTS;
  const finished = won || lost;

  const knownStatusByCard = useMemo(() => {
    const map = new Map<string, 'exact' | 'absent'>();
    for (const row of rows) {
      for (const r of row.results) {
        if (r.status === 'exact') map.set(r.card, 'exact');
        else if (r.status === 'absent' && !map.has(r.card)) map.set(r.card, 'absent');
      }
    }
    return map;
  }, [rows]);

  const toggleDraftCard = (card: string) => {
    if (finished) return;
    setDraft((prev) => {
      if (prev.includes(card)) return prev.filter((c) => c !== card);
      if (prev.length >= 5) return prev;
      playTableSound('card');
      return [...prev, card];
    });
  };

  // A short screen takes the smaller cards, so all six guesses stay in view.
  const cardSize = typeof window !== 'undefined' && window.innerHeight < 880 ? 'standard' : 'large';

  // Type a rank then a suit (A then S), Enter to check, Backspace to take a card back.
  // A ref, not state: two quick key presses must not wait for a redraw between them.
  const typedRank = useRef<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, button')) return;
      const key = e.key.toUpperCase();
      if (e.key === 'Enter') submitGuess();
      else if (e.key === 'Backspace') setDraft((prev) => prev.slice(0, -1));
      else if ((POKERDLE_RANKS as readonly string[]).includes(key)) typedRank.current = key;
      else if (typedRank.current && (POKERDLE_SUITS as readonly string[]).includes(key.toLowerCase())) {
        const card = `${typedRank.current}${key.toLowerCase()}`;
        typedRank.current = null;
        toggleDraftCard(card);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const submitGuess = () => {
    if (finished || draft.length !== 5) return;
    const tuple: [string, string, string, string, string] = [
      draft[0]!,
      draft[1]!,
      draft[2]!,
      draft[3]!,
      draft[4]!,
    ];
    const evalRow = evaluatePokerdleGuess(tuple, puzzle.secret);
    const nextRows = [...rows, evalRow];
    setRows(nextRows);
    setDraft([]);

    const didWin = evalRow.results.every((s) => s.status === 'exact');
    const didLose = !didWin && nextRows.length >= MAX_ATTEMPTS;
    if (didWin) {
      playTableSound('win');
      setStats(recordPokerdleResult(true, nextRows.length, puzzle.dateKey));
    } else if (didLose) {
      playTableSound('warn');
      setStats(recordPokerdleResult(false, nextRows.length, puzzle.dateKey));
    } else {
      playTableSound('confirm');
    }
  };

  const startPractice = () => {
    setPracticeCounter((c) => c + 1);
    setRows([]);
    setDraft([]);
    setCopyMsg(null);
  };

  const backToDaily = () => {
    setPracticeCounter(0);
    setRows([]);
    setDraft([]);
    setCopyMsg(null);
  };

  const handleCopyShare = () => {
    const grid = buildPokerdleShareGrid(puzzle, rows, won);
    try {
      void navigator.clipboard?.writeText?.(grid);
      setCopyMsg(loc('Emoji grid copied!', 'Сетка скопирована!', 'לוח האימוג׳י הועתק!'));
      window.setTimeout(() => setCopyMsg(null), 2600);
    } catch {
      setCopyMsg(grid);
    }
  };

  return (
    <div className={`${styles.wrap} ${room.screen}`}>
      <div className={styles.topBar}>
        <div className={styles.chipRow}>
          {onBack && (
            <Button variant="secondary" onClick={onBack}>
              {loc('← Back to Play', '← Назад в Игру', 'חזרה למשחק →')}
            </Button>
          )}
          <Chip>
            <PokerNotation>{loc(`Won ${stats.won} of ${stats.played}`, `Побед ${stats.won} из ${stats.played}`, `ניצחונות: ${stats.won} מתוך ${stats.played}`)}</PokerNotation>
          </Chip>
        </div>
        {isPractice ? (
          <Button variant="secondary" onClick={backToDaily}>
            {loc('Today’s Daily', 'Загадка дня', 'החידה היומית')}
          </Button>
        ) : (
          <Button variant="secondary" onClick={startPractice}>
            {loc('Practice mode', 'Тренировка', 'תרגול חופשי')}
          </Button>
        )}
      </div>

      <div className={styles.play}>
        <div className={styles.felt} dir="ltr">
          <div className={styles.row} aria-label={loc('The hidden hand', 'Загаданная рука', 'היד הנסתרת')} role="group">
            {puzzle.secret.map((card, i) => (
              <span key={i} className={styles.cell}>
                <PlayingCard card={card} size={cardSize} state={finished ? 'face' : 'back'} />
              </span>
            ))}
          </div>
          <div className={styles.board} role="grid" aria-label={loc('Your guesses', 'Ваши попытки', 'הניחושים שלך')}>
            {Array.from({ length: MAX_ATTEMPTS }).map((_, rIdx) => {
              const submitted = rows[rIdx];
              const isCurrent = !finished && rIdx === rows.length;
              return (
                <div key={rIdx} className={cx(styles.row, isCurrent && styles.rowCurrent)} role="row">
                  {Array.from({ length: 5 }).map((__, cIdx) => {
                    const slot = submitted?.results[cIdx];
                    const card = slot?.card ?? (isCurrent ? draft[cIdx] : undefined);
                    const mark = slot ? markOf(slot) : null;
                    return (
                      <span key={cIdx} className={cx(styles.cell, mark && MARK_CLASS[mark])} role="gridcell">
                        {card ? (
                          <PlayingCard card={card} size={cardSize} dimmed={mark === 'miss'} />
                        ) : (
                          <PlayingCard size={cardSize} state="slot" />
                        )}
                        <span className={styles.mark}>{mark ? markName(mark) : ''}</span>
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <Panel
          label={
            isPractice
              ? loc('Practice puzzle', 'Тренировочная загадка', 'חידת תרגול')
              : loc(`Daily puzzle · ${todayKey}`, `Загадка дня · ${todayKey}`, `חידה יומית · ${todayKey}`)
          }
          title={loc(
            `Find the hidden ${formatCategoryName(puzzle.category).toLowerCase()}`,
            `Угадайте руку: ${formatCategoryName(puzzle.category).toLowerCase()}`,
            `מצאו את היד הנסתרת: ${formatCategoryName(puzzle.category)}`,
          )}
        >
          <div className={styles.side}>
            <p className={styles.subText}>
              {loc(
                'Five cards, ordered from high to low. You have six guesses, and each one shows what was right.',
                'Пять карт от старшей к младшей. У вас шесть попыток, и каждая показывает, что совпало.',
                'חמישה קלפים מהגבוה לנמוך. יש שישה ניחושים, וכל אחד מראה מה היה נכון.',
              )}
            </p>
            <ul className={styles.legend}>
              {MARKS.map((mark) => (
                <li key={mark} className={styles.legendItem}>
                  <span className={cx(styles.swatch, MARK_CLASS[mark])}>{markName(mark)}</span>
                  <span>{markMeaning(mark)}</span>
                </li>
              ))}
            </ul>
            {finished ? (
            <div className={styles.resultBox}>
              <Lamp mood={won ? 'approving' : 'curious'} size={44} />
              <p className={styles.subText}>
                {won
                  ? loc(
                      `Solved in ${rows.length} / 6! Hand: ${puzzle.secret.map(formatCardGlyph).join(' ')}`,
                      `Отгадано за ${rows.length} / 6! Рука: ${puzzle.secret.map(formatCardGlyph).join(' ')}`,
                      `פתרת ב-${rows.length} / 6! היד: ${puzzle.secret.map(formatCardGlyph).join(' ')}`,
                    )
                  : loc(
                      `Out of guesses! Secret hand was ${puzzle.secret.map(formatCardGlyph).join(' ')}.`,
                      `Попытки закончились! Загаданная рука: ${puzzle.secret.map(formatCardGlyph).join(' ')}.`,
                      `נגמרו הניחושים! היד הסודית הייתה ${puzzle.secret.map(formatCardGlyph).join(' ')}.`,
                    )}
              </p>
              <div className={styles.actionsRow}>
                <Button variant="primary" onClick={handleCopyShare}>
                  {copyMsg ?? loc('Share emoji grid', 'Поделиться сеткой', 'שתף לוח אימוג׳י')}
                </Button>
                <Button variant="secondary" onClick={startPractice}>
                  {loc('Play another puzzle', 'Ещё одна загадка', 'עוד חידה')}
                </Button>
              </div>
              <dl className={styles.spread} aria-label={loc('Past wins by number of guesses', 'Победы по числу попыток', 'ניצחונות לפי מספר הניחושים')}>
                {stats.distribution.map((count, i) => (
                  <div key={i} className={styles.spreadRow}>
                    <dt>{i + 1}</dt>
                    <dd className={styles.spreadTrack}>
                      <span
                        className={styles.spreadFill}
                        style={{ transform: `scaleX(${count / Math.max(1, ...stats.distribution)})` }}
                      />
                    </dd>
                    <dd className={styles.spreadCount}>{count}</dd>
                  </div>
                ))}
              </dl>
            </div>
            ) : (
              <>
              <div className={styles.actionsRow}>
                <Button
                  variant="primary"
                  disabled={draft.length !== 5}
                  onClick={submitGuess}
                >
                  {loc(`Submit guess (${draft.length}/5)`, `Проверить (${draft.length}/5)`, `שלח ניחוש (${draft.length}/5)`)}
                </Button>
                <Button
                  variant="secondary"
                  disabled={draft.length === 0}
                  onClick={() => setDraft((prev) => prev.slice(0, -1))}
                >
                  {loc('Undo card', 'Убрать карту', 'מחק קלף')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={draft.length === 0}
                  onClick={() => setDraft([])}
                >
                  {loc('Clear', 'Очистить', 'נקה')}
                </Button>
              </div>

              <div className={styles.deckGrid} dir="ltr">
                {POKERDLE_SUITS.map((suit) => {
                  const isRed = suit === 'h' || suit === 'd';
                  return (
                    <div key={suit} className={styles.suitRow}>
                      {POKERDLE_RANKS.map((rank) => {
                        const card = `${rank}${suit}`;
                        const isPicked = draft.includes(card);
                        const known = knownStatusByCard.get(card);
                        return (
                          <button
                            key={card}
                            type="button"
                            className={cx(
                              styles.cardKey,
                              isRed && styles.suitRed,
                              isPicked && styles.cardKeySelected,
                              known === 'exact' && styles.cardKeyExact,
                              known === 'absent' && !isPicked && styles.cardKeyAbsent,
                            )}
                            disabled={!isPicked && draft.length >= 5}
                            onClick={() => toggleDraftCard(card)}
                          >
                            {formatCardGlyph(card)}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
                <p className={styles.subText}>
                  {loc(
                    'Keyboard: a rank then a suit letter (A, then S, H, D or C). Enter checks the guess.',
                    'С клавиатуры: ранг, затем буква масти (A, затем S, H, D или C). Enter проверяет.',
                    'מהמקלדת: דרגה ואז אות הצורה (A ואז S, H, D או C). Enter בודק.',
                  )}
                </p>
              </>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
