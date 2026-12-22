import {
  explainHandClassDecision,
} from '../../../engine-api';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import { loc, t } from '../../../i18n';
import styles from './StrategyRoom.module.css';
import { localizeSolverLabel, type PostflopSolverModel } from './postflopSolverModel';

/** Right-click actions on a matrix cell. */
export function MatrixContextMenu({ model }: { model: PostflopSolverModel }) {
  const { solver, matrixMenuRef, board, inspection, cellMap, setNodeLockOpen, matrixMenu, setMatrixMenu, setMatrixMenuFeedback } = model;
  return (
    <>
      {matrixMenu && (() => {
        const menuCell = cellMap.get(matrixMenu.handClass) ?? null;
        return (
          <div
            ref={matrixMenuRef}
            role="menu"
            aria-label={loc(
              `Actions for ${matrixMenu.handClass}`,
              `Действия для ${matrixMenu.handClass}`,
              `פעולות עבור ${matrixMenu.handClass}`,
            )}
            className={styles.matrixContextMenu}
            style={{ left: `${matrixMenu.x}px`, top: `${matrixMenu.y}px` }}
          >
            <div className={styles.matrixContextHead} dir="ltr">
              <span className={styles.matrixContextHand}>{matrixMenu.handClass}</span>
              <span className={styles.matrixContextMeta}>
                {menuCell
                  ? `EV ${menuCell.evBb} bb`
                  : loc('Not in range', 'Не в диапазоне', 'לא בטווח')}
              </span>
            </div>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              disabled={!menuCell}
              onClick={() => {
                if (!menuCell || !inspection) return;
                const domFreq = Math.round(
                  (menuCell.actionFrequencies[menuCell.dominantActionLabel] ?? 0.5) * 100,
                );
                const why = explainHandClassDecision({
                  handClass: menuCell.handClass,
                  position: inspection.player === 0 ? 'OOP' : 'IP',
                  stackBb: solver.effectiveStackBbSignal.value,
                  dominantAction: menuCell.dominantActionLabel,
                  dominantPct: domFreq,
                  isCloseCall: menuCell.isCloseCall,
                  street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                });
                addPinnedNote({
                  title: `${menuCell.handClass} · ${board.join(' ')}`,
                  body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                  sourceRoom: 'solver',
                  handClass: menuCell.handClass,
                });
                setMatrixMenu(null);
                setMatrixMenuFeedback(
                  loc(
                    `Pinned ${menuCell.handClass} takeaway`,
                    `Вывод по ${menuCell.handClass} закреплён`,
                    `תובנת ${menuCell.handClass} ננעצה`,
                  ),
                );
                window.setTimeout(() => setMatrixMenuFeedback(null), 2200);
              }}
            >
              {loc('Pin takeaway', 'Закрепить вывод', 'נעץ תובנה')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              disabled={!menuCell}
              onClick={() => {
                if (!menuCell) return;
                const parts = Object.entries(menuCell.actionFrequencies)
                  .filter(([, f]) => f >= 0.005)
                  .sort((a, b) => b[1] - a[1])
                  .map(
                    ([lbl, f]) =>
                      `${localizeSolverLabel(lbl)} ${Math.round(f * 100)}%`,
                  );
                const summary = `${menuCell.handClass}: ${parts.join(' · ')}`;
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(summary).catch(() => {});
                }
                setMatrixMenu(null);
                setMatrixMenuFeedback(
                  loc(
                    `Copied: ${summary}`,
                    `Скопировано: ${summary}`,
                    `הועתק: ${summary}`,
                  ),
                );
                window.setTimeout(() => setMatrixMenuFeedback(null), 2400);
              }}
            >
              {loc('Copy frequencies', 'Скопировать частоты', 'העתק תדירויות')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              onClick={() => {
                solver.selectedHandClassSignal.value = matrixMenu.handClass;
                setNodeLockOpen(true);
                setMatrixMenu(null);
              }}
            >
              {loc('Open Node-Locking', 'Открыть нод-локинг', 'פתח נעילת צומת')}
            </button>
          </div>
        );
      })()}
    </>
  );
}
