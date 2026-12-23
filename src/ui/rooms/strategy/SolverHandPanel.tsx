import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import { explainHandClassDecision } from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { AskTeacherMenu } from '../../kit/explanation-card/AskTeacherMenu';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';
import { localizeSolverLabel, type PostflopSolverModel } from './postflopSolverModel';

/** The hand picked in the grid, beside the grid: what each action is worth and why the baseline mixes. */
export function SolverHandPanel({ model }: { model: PostflopSolverModel }) {
  const { solver, street, board, evSummary, inspection, selectedCellCombos, selectedCellSummary } = model;
  if (!inspection || !selectedCellSummary) return null;
  const potBb = solver.potBbSignal.value;
  const action = localizeSolverLabel(selectedCellSummary.dominantActionLabel);
  return (
    <Panel title={t('strategy.solver.comboInspectorHeading', { hand: selectedCellSummary.handClass })}>
      <div className={styles.chipGroup}>
        <Chip>
          <PokerNotation>{`EV ${selectedCellSummary.evBb} bb`}</PokerNotation>
        </Chip>
        {/* Flop values are an estimate too rough to compare actions by the number (AL-22). */}
        {board.length > 3 &&
          selectedCellSummary.actionEvsBb &&
          Object.entries(selectedCellSummary.actionEvsBb).map(([label, ev]) => (
            <Chip key={label}>
              <PokerNotation>
                {`${localizeSolverLabel(label)}: ${formatNumber(ev, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} bb`}
              </PokerNotation>
            </Chip>
          ))}
        {selectedCellSummary.isCloseCall && (
          <Chip>{t('strategy.solver.closeCallBadge')}</Chip>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            const domFreq = Math.round(
              (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
            );
            const why = explainHandClassDecision({
              handClass: selectedCellSummary.handClass,
              position: inspection.player === 0 ? 'OOP' : 'IP',
              stackBb: solver.effectiveStackBbSignal.value,
              dominantAction: selectedCellSummary.dominantActionLabel,
              dominantPct: domFreq,
              isCloseCall: selectedCellSummary.isCloseCall,
              street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
            });
            addPinnedNote({
              title: `${selectedCellSummary.handClass} · ${board.join(' ')}`,
              body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
              sourceRoom: 'solver',
              handClass: selectedCellSummary.handClass,
            });
          }}
        >
          {t('pinboard.pinBtn')}
        </Button>
      </div>
      {(() => {
        const domFreq = Math.round(
          (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
        );
        const why = explainHandClassDecision({
          handClass: selectedCellSummary.handClass,
          position: inspection.player === 0 ? 'OOP' : 'IP',
          stackBb: solver.effectiveStackBbSignal.value,
          dominantAction: selectedCellSummary.dominantActionLabel,
          dominantPct: domFreq,
          isCloseCall: selectedCellSummary.isCloseCall,
          street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
        });
        return (
          <p className={styles.panelDesc}>
            {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
          </p>
        );
      })()}
      <div className={styles.colStack}>
        {(() => {
          const grouped = new Map<
            string,
            {
              readonly cardsList: string[];
              readonly evBb: number;
              readonly isCloseCall: boolean;
              readonly mixText: string;
            }
          >();
          for (const c of selectedCellCombos) {
            const mixText = Object.entries(c.actionFrequencies)
              .filter(([, f]) => f > 0.01)
              .map(
                ([lbl, f]) =>
                  `${localizeSolverLabel(lbl)} ${formatNumber(Math.round(f * 100))}%`,
              )
              .join(' · ');
            const key = `${c.evBb.toFixed(2)}|${mixText}|${c.isCloseCall ? 1 : 0}`;
            const existing = grouped.get(key);
            const glyph = c.cards.map(formatCardGlyph).join('');
            if (existing) {
              existing.cardsList.push(glyph);
            } else {
              grouped.set(key, {
                cardsList: [glyph],
                evBb: c.evBb,
                isCloseCall: c.isCloseCall,
                mixText,
              });
            }
          }
          return [...grouped.entries()].map(([key, g]) => (
            <div key={key} className={styles.rulesBar}>
              <PokerNotation>
                {`${g.cardsList.join(' ')} · EV ${g.evBb}bb${g.isCloseCall ? ' (~)' : ''}`}
              </PokerNotation>
              {g.mixText}
            </div>
          ));
        })()}
      </div>
      <PanelSection label={loc('Ask the Teacher', 'Спросить тренера', 'שאל את המאמן')}>
        <AskTeacherMenu
          facts={{
            street,
            heroHand: selectedCellSummary.handClass,
            potBb,
            spr: potBb > 0 ? solver.effectiveStackBbSignal.value / potBb : undefined,
            chosenAction: action,
            bestAction: action,
            measuredErrorBb: (evSummary?.exploitabilityPctPot ?? 0.5) * potBb * 0.01,
            tier: 'estimated',
            bestActionFreqPct: (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0) * 100,
          }}
        />
      </PanelSection>
    </Panel>
  );
}
