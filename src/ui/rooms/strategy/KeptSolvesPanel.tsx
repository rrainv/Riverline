import { useEffect, useState } from 'preact/hooks';
import {
  keptSolvesSignal,
  pinKeptSolve,
  refreshKeptSolves,
  removeKeptSolves,
  searchKeptSolves,
  type KeptSolve,
} from '../../../domain/solver/keptSolves';
import { appearanceSignal } from '../../../domain/appearance';
import type { SolverStore } from '../../../domain/solver';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { TextField } from '../../kit/input/TextField';
import { Panel } from '../../kit/panel/Panel';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';

const FIRST_SHOWN = 5;

/** Solves kept on this computer, found by their board. Not shown until there is one. */
export function KeptSolvesPanel({ solver }: { readonly solver: SolverStore }) {
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  useEffect(() => void refreshKeptSolves(), []);
  const all = keptSolvesSignal.value;
  if (all.length === 0) return null;
  const found = searchKeptSolves(all, search);
  const shown = showAll ? found : found.slice(0, FIRST_SHOWN);
  const busy = solver.statusSignal.value === 'running';
  const day = new Intl.DateTimeFormat(appearanceSignal.value.lang, { day: 'numeric', month: 'short' });
  const boardOf = (kept: KeptSolve) => kept.question.board.map(formatCardGlyph).join(' ');

  return (
    <Panel title={loc('Kept solves', 'Сохранённые расчёты', 'פתרונות שמורים')}>
      {all.length > FIRST_SHOWN && (
        <TextField
          value={search}
          onValueChange={setSearch}
          placeholder={loc('Find a board, such as A 7 2', 'Найти борд, например A 7 2', 'חפשו לוח, למשל A 7 2')}
          ariaLabel={loc('Find a kept solve by its board', 'Найти расчёт по борду', 'חיפוש פתרון לפי הלוח')}
        />
      )}
      {shown.map((kept) => (
        <div key={kept.id} className={styles.keptRow}>
          <button type="button" className={styles.keptOpen} disabled={busy} onClick={() => void solver.openKeptSolve(kept)}>
            <PokerNotation>{boardOf(kept)}</PokerNotation>
            <span className={styles.panelDesc}>
              <PokerNotation>{`${formatNumber(kept.question.potBb)} / ${formatNumber(kept.question.effectiveStackBb)} bb`}</PokerNotation>
              {' · '}
              {day.format(kept.savedAtMs)}
            </span>
          </button>
          {!kept.complete ? (
            <Chip>{loc('Solves again', 'Посчитает заново', 'ייפתר מחדש')}</Chip>
          ) : (
            kept.olderVersion && <Chip>{loc('Older version', 'Старая версия', 'גרסה ישנה')}</Chip>
          )}
          <Button
            variant="secondary"
            ariaLabel={loc(`${kept.pinned ? 'Unpin' : 'Pin'} ${boardOf(kept)}`, `${kept.pinned ? 'Открепить' : 'Закрепить'} ${boardOf(kept)}`, `${kept.pinned ? 'ביטול הצמדה של' : 'הצמדת'} ${boardOf(kept)}`)}
            onClick={() => void pinKeptSolve(kept.id, !kept.pinned)}
          >
            {kept.pinned ? loc('Unpin', 'Открепить', 'בטל הצמדה') : loc('Pin', 'Закрепить', 'הצמד')}
          </Button>
          <Button
            variant="secondary"
            ariaLabel={loc(`Remove ${boardOf(kept)}`, `Удалить ${boardOf(kept)}`, `הסרת ${boardOf(kept)}`)}
            onClick={() => void removeKeptSolves(kept.id)}
          >
            {loc('Remove', 'Удалить', 'הסר')}
          </Button>
        </div>
      ))}
      {found.length === 0 && (
        <p className={styles.panelDesc}>{loc('No kept solve has these cards.', 'Нет расчётов с такими картами.', 'אין פתרון שמור עם הקלפים האלה.')}</p>
      )}
      {found.length > FIRST_SHOWN && (
        <div className={styles.rulesControls}>
          <Button variant="secondary" onClick={() => setShowAll(!showAll)}>
            {showAll
              ? loc('Show fewer', 'Показать меньше', 'הצג פחות')
              : loc(`Show all ${found.length}`, `Показать все: ${found.length}`, `הצג את כל ${found.length}`)}
          </Button>
        </div>
      )}
    </Panel>
  );
}
