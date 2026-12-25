import type { SolverStore } from '../../../domain/solver';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import styles from './StrategyRoom.module.css';

function toneForLabel(label: string): MixSegmentTone {
  const lower = label.toLowerCase();
  if (lower.includes('fold')) return 'fold';
  if (lower.includes('check') || lower.includes('call')) return 'call';
  if (lower.includes('all')) return 'raise3';
  return 'raise1';
}

function playerSeatLabel(idx: number): string {
  if (idx === 0) return loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)');
  if (idx === 1) return loc('Middle (P2)', 'Средний (P2)', 'אמצעי (P2)');
  return loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)');
}

/** Interactive result explorer for native 3-player river solves. */
export function RiverThreeResultPanel({ solver }: { solver: SolverStore }) {
  const res = solver.riverThreeResultSignal.value;
  const nodeId = solver.riverThreeNodeIdSignal.value;
  const strat = solver.riverThreeStrategySignal.value;
  if (!res || !strat) return null;

  const node = res.nodes[nodeId];
  if (!node) return null;

  const segments: MixSegment[] = node.actionLabels.map((label, i) => ({
    id: `${nodeId}-${label}-${i}`,
    label: `${label} ${Math.round((strat.actionFreqs[i] ?? 0) * 100)}%`,
    pct: Math.round((strat.actionFreqs[i] ?? 0) * 1000) / 10,
    tone: toneForLabel(label),
  }));

  return (
    <Panel
      tourAnchor="solver-result"
      title={loc('3-player river solution', 'Решение ривера на 3 игроков', 'פתרון ריבר ל-3 שחקנים')}
      tier={{
        tier: 'estimated',
        detail: loc(
          `Worst gain ${formatNumber(res.worstGainPctPot, { maximumFractionDigits: 2 })}% pot`,
          `Макс. отклонение ${formatNumber(res.worstGainPctPot, { maximumFractionDigits: 2 })}% банка`,
          `רווח חריגה מרבי ${formatNumber(res.worstGainPctPot, { maximumFractionDigits: 2 })}% מהקופה`,
        ),
      }}
    >
      <p className={styles.panelDesc}>
        {loc(
          'With three players there is no unique equilibrium proof. Worst gain measures the most any single player could gain by deviating while the other two stay fixed.',
          'Для трёх игроков нет доказательства единственного равновесия. Макс. отклонение показывает наибольший возможный выигрыш одного игрока при фиксированных стратегиях двух других.',
          'עם שלושה שחקנים אין הוכחת שיווי משקל יחיד. רווח חריגה מרבי מודד כמה לכל היותר שחקן יחיד יכול להרוויח מסטייה כשהשניים האחרים נשארים קבועים.',
        )}
      </p>

      <FactTileRow>
        <FactTile label={playerSeatLabel(0)} value={res.valuesBb[0]} decimals={2} unit="bb" instant />
        <FactTile label={playerSeatLabel(1)} value={res.valuesBb[1]} decimals={2} unit="bb" instant />
        <FactTile label={playerSeatLabel(2)} value={res.valuesBb[2]} decimals={2} unit="bb" instant />
      </FactTileRow>

      <PanelSection
        label={loc(
          `Node #${nodeId} · ${playerSeatLabel(node.player)} to act`,
          `Узел #${nodeId} · Ход: ${playerSeatLabel(node.player)}`,
          `צומת #${nodeId} · תור: ${playerSeatLabel(node.player)}`,
        )}
      >
        <MixBar segments={segments} />
        <div className={styles.rulesBar}>
          <div className={styles.chipGroup}>
            {node.actionLabels.map((label, i) => {
              const kid = node.kids[i];
              const pct = Math.round((strat.actionFreqs[i] ?? 0) * 100);
              const kidNode = kid !== undefined ? res.nodes[kid] : undefined;
              const isDecisionChild = kidNode !== undefined && kidNode.kids.length > 0;
              return isDecisionChild ? (
                <Button
                  key={`r3-act-${i}`}
                  variant="secondary"
                  onClick={() => void solver.inspectRiverThreeNode(kid!)}
                >
                  <PokerNotation>{`${label} ${pct}%`}</PokerNotation>
                </Button>
              ) : (
                <Chip key={`r3-act-${i}`}>
                  <PokerNotation>{`${label} ${pct}%`}</PokerNotation>
                </Chip>
              );
            })}
          </div>
          {nodeId !== 0 && (
            <Button variant="secondary" onClick={() => void solver.inspectRiverThreeNode(0)}>
              {loc('Back to root', 'К корню', 'חזרה לשורש')}
            </Button>
          )}
        </div>
      </PanelSection>
    </Panel>
  );
}
