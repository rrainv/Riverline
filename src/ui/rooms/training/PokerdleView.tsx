import { useMemo, useState } from 'preact/hooks';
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
  type PokerdleStats,
} from '../../../domain/training/pokerdleStore';
import { loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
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
      <Panel
        label={
          isPractice
            ? loc('Endless Practice Mode', 'Бесконечная тренировка', 'מצב תרגול חופשי')
            : loc(`Daily Puzzle · ${todayKey}`, `Ежедневная загадка · ${todayKey}`, `חידה יומית · ${todayKey}`)
        }
        title={loc('Pokerdle · 5-Card Deduction', 'Pokerdle · Угадайте 5 карт', 'Pokerdle · ניחוש יד של 5 קלפים')}
      >
        <div className={styles.wrap}>
          <div className={styles.topBar}>
            <div className={styles.chipRow}>
              {onBack && (
                <Button variant="secondary" onClick={onBack}>
                  {loc('← Back to Play', '← Назад в Игру', 'חזרה למשחק →')}
                </Button>
              )}
              <Chip>
                {loc(
                  `Clue: ${formatCategoryName(puzzle.category)} (sorted high → low)`,
                  `Подсказка: ${formatCategoryName(puzzle.category)} (от старшей к младшей)`,
                  `רמז: ${formatCategoryName(puzzle.category)} (מהגבוה לנמוך)`,
                )}
              </Chip>
            </div>
            <div className={styles.chipRow}>
              <Chip>
                <PokerNotation>{`Won ${stats.won}/${stats.played}`}</PokerNotation>
              </Chip>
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
          </div>

          <div className={styles.play}>
          <div className={styles.board} dir="ltr" role="grid" aria-label={loc('Your guesses', 'Ваши попытки', 'הניחושים שלך')}>
            {Array.from({ length: MAX_ATTEMPTS }).map((_, rIdx) => {
              const submitted = rows[rIdx];
              const isCurrent = !finished && rIdx === rows.length;
              return (
                <div key={rIdx} className={styles.row} role="row">
                  {Array.from({ length: 5 }).map((__, cIdx) => {
                    if (submitted) {
                      const slot = submitted.results[cIdx]!;
                      const statusClass =
                        slot.status === 'exact'
                          ? styles.tileExact
                          : slot.status === 'present'
                            ? styles.tilePresent
                            : slot.status === 'rank_only'
                              ? styles.tileRankOnly
                              : styles.tileAbsent;
                      const hint =
                        slot.status === 'exact'
                          ? '✓'
                          : slot.status === 'present'
                            ? 'MOVE'
                            : slot.status === 'rank_only'
                              ? 'RANK'
                              : slot.suitMatch
                                ? 'SUIT'
                                : '';
                      return (
                        <div key={cIdx} className={cx(styles.tile, statusClass)} role="gridcell">
                          <span>{formatCardGlyph(slot.card)}</span>
                          {hint && <span className={styles.tileHint}>{hint}</span>}
                        </div>
                      );
                    }
                    const draftCard = isCurrent ? draft[cIdx] : undefined;
                    return (
                      <div
                        key={cIdx}
                        className={cx(styles.tile, draftCard && styles.tileDraft)}
                        role="gridcell"
                      >
                        {draftCard ? formatCardGlyph(draftCard) : ''}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          <div className={styles.side}>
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
            </>
          )}
          </div>
          </div>
        </div>
      </Panel>
    </div>
  );
}
