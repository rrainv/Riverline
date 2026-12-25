import { useRef, useState } from 'preact/hooks';
import { CANONICAL_12_FLOPS } from '../../../../engine';
import { isTauriDesktop } from '../../../domain/desktop/desktopBridge';
import { ensureFlopModelLoaded } from '../../../domain/desktop/flopModel';
import { parsePlayerHandInput } from '../../../domain/shorthand';
import type { SolverStore } from '../../../domain/solver';
import {
  runAggregateFlopStudy,
  summarizeAggregateFlopRows,
  type AggregateFlopRow,
} from '../../../domain/solver/aggregateFlopStudy';
import { getSharedEngineClient, getSharedSolverClient } from '../../../engine-api';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { ProgressBar } from '../../kit/progress-bar/ProgressBar';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';

function parseRange(text: string): Record<string, number> {
  const parsed = parsePlayerHandInput(text, { deadCards: [], engine: getSharedEngineClient() });
  if (!parsed.ok || parsed.kind !== 'range') return {};
  const out: Record<string, number> = {};
  for (const entry of parsed.weightedRange.entries) {
    if ('weight' in entry && entry.weight > 0) out[entry.comboId] = entry.weight;
  }
  return out;
}

/** Batch 12-flop aggregate report across canonical textures using the local neural flop solver. */
export function AggregateFlopStudyPanel({ solver }: { solver: SolverStore }) {
  const [rows, setRows] = useState<readonly AggregateFlopRow[]>([]);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const summary = summarizeAggregateFlopRows(rows);
  const total = CANONICAL_12_FLOPS.length;

  const start = async () => {
    setError(null);
    if (!isTauriDesktop()) {
      setError(
        loc(
          '12-flop aggregate study uses the local neural flop solver in Riverline Desktop.',
          'Агрегированный отчёт по 12 флопам использует локальную нейросеть в десктопной версии Riverline.',
          'דוח אגרגציה של 12 פלופים משתמש ברשת הנוירונים המקומית בגרסת שולחן העבודה של Riverline.',
        ),
      );
      return;
    }
    const oop = parseRange(solver.oopRangeTextSignal.value);
    const ip = parseRange(solver.ipRangeTextSignal.value);
    if (Object.keys(oop).length === 0 || Object.keys(ip).length === 0) {
      setError(
        loc(
          'Enter valid OOP and IP ranges first.',
          'Сначала введите корректные диапазоны OOP и IP.',
          'הזינו קודם טווחי OOP ו-IP תקינים.',
        ),
      );
      return;
    }
    if ((await ensureFlopModelLoaded()) !== 'ready') {
      setError(
        loc(
          'Load the flop neural model first.',
          'Сначала загрузите нейросеть для флопа.',
          'טענו קודם את מודל הנוירונים לפלופ.',
        ),
      );
      return;
    }

    cancelRef.current = false;
    setRunning(true);
    setRows([]);
    setDoneCount(0);
    try {
      const res = await runAggregateFlopStudy({
        client: getSharedSolverClient(),
        potBb: solver.potBbSignal.value,
        effectiveStackBb: solver.effectiveStackBbSignal.value,
        rakePct: solver.rakePctSignal.value / 100,
        rakeCapBb: solver.rakeCapBbSignal.value,
        oopRange: oop,
        ipRange: ip,
        isCancelled: () => cancelRef.current,
        onProgress: (done, _t, currentRows) => {
          setDoneCount(done);
          setRows(currentRows);
        },
      });
      setRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const stop = () => {
    cancelRef.current = true;
    getSharedSolverClient().cancel();
  };

  return (
    <Panel
      title={loc('12-flop aggregate study', 'Агрегированный отчёт (12 флопов)', 'דוח אגרגציה (12 פלופים)')}
      tier={{
        tier: 'estimated',
        detail: summary
          ? loc(
              `${summary.count}/${total} flops · avg bet ${formatNumber(summary.avgTotalBetPct)}%`,
              `${summary.count}/${total} флопов · ср. бет ${formatNumber(summary.avgTotalBetPct)}%`,
              `${summary.count}/${total} פלופים · ממוצע הימור ${formatNumber(summary.avgTotalBetPct)}%`,
            )
          : loc('Canonical 12-flop subset', '12 типовых текстур флопа', '12 טקסטורות פלופ קנוניות'),
      }}
    >
      <p className={styles.panelDesc}>
        {loc(
          'Solve your current OOP and IP ranges across 12 representative flop textures (~18 s on desktop) to see overall OOP c-bet and check patterns.',
          'Рассчитайте текущие диапазоны OOP и IP на 12 типовых флопах (~18 с на десктопе), чтобы увидеть общую картину контбетов и чеков OOP.',
          'פתרו את טווחי ה-OOP וה-IP הנוכחיים על 12 טקסטורות פלופ מייצגות (~18 שנ׳ בדסקטופ) כדי לראות דפוסי סי-בט וצ׳ק כלליים של OOP.',
        )}
      </p>

      <div className={styles.rulesControls}>
        {running ? (
          <Button variant="secondary" onClick={stop}>
            {loc(`Stop (${doneCount}/${total})`, `Остановить (${doneCount}/${total})`, `עצור (${doneCount}/${total})`)}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void start()}>
            {loc('Run 12-flop report', 'Запустить отчёт по 12 флопам', 'הרץ דוח 12 פלופים')}
          </Button>
        )}
      </div>

      {running && (
        <ProgressBar
          fraction={doneCount / total}
          label={loc(`Solving flop ${doneCount + 1} of ${total}`, `Расчёт флопа ${doneCount + 1} из ${total}`, `פותר פלופ ${doneCount + 1} מתוך ${total}`)}
        />
      )}

      {error && <p className={styles.panelDesc}>{error}</p>}

      {summary && (
        <PanelSection label={loc('Average across solved flops (OOP)', 'Среднее по флопам (OOP)', 'ממוצע בין הפלופים (OOP)')}>
          <div className={styles.chipGroup}>
            <Chip>
              <PokerNotation>{`OOP EV ${formatNumber(summary.avgOopEvBb, { maximumFractionDigits: 2 })} bb`}</PokerNotation>
            </Chip>
            <Chip>
              <PokerNotation>{`${loc('Check', 'Чек', 'צ׳ק')} ${formatNumber(summary.avgCheckPct)}%`}</PokerNotation>
            </Chip>
            <Chip>
              <PokerNotation>{`${loc('Bet', 'Бет', 'הימור')} ${formatNumber(summary.avgTotalBetPct)}%`}</PokerNotation>
            </Chip>
          </div>
        </PanelSection>
      )}

      {rows.length > 0 && (
        <PanelSection label={loc('Per-flop OOP mix (click to open)', 'Микс OOP по флопам (нажмите, чтобы открыть)', 'מיקס OOP לפי פלופ (לחץ לפתיחה)')}>
          <div className={styles.colStack}>
            {rows.map((r) => (
              <div key={r.flop.id} className={styles.rulesBar}>
                <PokerNotation>
                  {`${r.flop.cards.map(formatCardGlyph).join(' ')} · ${loc('Chk', 'Чек', 'צ׳ק')} ${formatNumber(Math.round(r.checkPct))}% · ${loc('Bet', 'Бет', 'הימור')} ${formatNumber(Math.round(r.totalBetPct))}% · EV ${formatNumber(r.oopEvBb, { maximumFractionDigits: 1 })} bb`}
                </PokerNotation>
                <Button
                  variant="secondary"
                  onClick={() => {
                    solver.streetSignal.value = 'flop';
                    solver.boardSignal.value = [...r.flop.cards];
                    void solver.confirmAndSolve();
                  }}
                >
                  {loc('Open', 'Открыть', 'פתח')}
                </Button>
              </div>
            ))}
          </div>
        </PanelSection>
      )}
    </Panel>
  );
}
