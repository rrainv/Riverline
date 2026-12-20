import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  isTauriDesktop,
  solvePushFoldNative,
  type NativePushFoldResponse,
} from '../../../domain/desktop/desktopBridge';
import { lookupPushFoldRow } from '../../../../engine/personal-strategy/pushfold-table';
import { formatNumber, loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import styles from './PushFoldIcmView.module.css';

interface PushFoldPreset {
  readonly id: string;
  readonly label: readonly [string, string, string];
  readonly stacksBb: readonly number[];
  readonly payouts: readonly number[];
  readonly anteBb: number;
  readonly bbAnteBb: number;
}

const PRESETS: readonly PushFoldPreset[] = [
  {
    id: 'hu_10bb',
    label: ['HU 10bb ChipEV', 'HU 10bb ChipEV', 'HU 10bb ChipEV'],
    stacksBb: [10, 10],
    payouts: [],
    anteBb: 0,
    bbAnteBb: 0,
  },
  {
    id: 'sng_bubble_4',
    label: ['4-Max SNG Bubble', 'Баббл 4-макс SNG', 'בועת 4-מקס SNG'],
    stacksBb: [20, 12, 4, 12],
    payouts: [50, 30, 20],
    anteBb: 0.125,
    bbAnteBb: 0,
  },
  {
    id: 'ft_6max_bba',
    label: ['6-Max Final Table (BBA)', 'Финалка 6-макс (BBA)', 'שולחן גמר 6-מקס (BBA)'],
    stacksBb: [16, 11, 19, 8, 14, 7],
    payouts: [40, 25, 17, 11, 7],
    anteBb: 0,
    bbAnteBb: 1.0,
  },
  {
    id: 'ft_9max_bba',
    label: ['9-Max Final Table (BBA)', 'Финалка 9-макс (BBA)', 'שולחן גמר 9-מקס (BBA)'],
    stacksBb: [12, 9, 15, 8, 18, 10, 14, 6, 11],
    payouts: [35, 22, 15, 11, 8, 5, 4],
    anteBb: 0,
    bbAnteBb: 1.0,
  },
];

const SEAT_LABELS_BY_N: Record<number, readonly string[]> = {
  2: ['SB', 'BB'],
  3: ['BTN', 'SB', 'BB'],
  4: ['CO', 'BTN', 'SB', 'BB'],
  5: ['HJ', 'CO', 'BTN', 'SB', 'BB'],
  6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  7: ['UTG', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  8: ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  9: ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
};

function parseNumberList(raw: string): number[] {
  return raw
    .split(/[,\s]+/)
    .map((s) => Number(s.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
}

export function PushFoldIcmView() {
  const desktop = isTauriDesktop();
  const [stacks, setStacks] = useState<number[]>([20, 12, 4, 12]);
  const [payoutsText, setPayoutsText] = useState<string>('50, 30, 20');
  const [anteBb, setAnteBb] = useState<number>(0.125);
  const [bbAnteBb, setBbAnteBb] = useState<number>(0);
  const [maxCallers, setMaxCallers] = useState<1 | 2>(2);

  const [result, setResult] = useState<NativePushFoldResponse | null>(null);
  const [solving, setSolving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Selected view mode: either open-push for seat `selectedPusher`, or call by `selectedCaller` vs `selectedPusher`.
  const [selectedPusher, setSelectedPusher] = useState<number>(0);
  const [selectedCaller, setSelectedCaller] = useState<number | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const seatLabels = SEAT_LABELS_BY_N[stacks.length] ?? stacks.map((_, i) => `S${i + 1}`);

  async function runSolve(
    nextStacks = stacks,
    nextPayoutsText = payoutsText,
    nextAnte = anteBb,
    nextBbAnte = bbAnteBb,
    nextMaxCallers = maxCallers,
  ) {
    if (!desktop) return;
    setSolving(true);
    setError(null);
    try {
      const payouts = parseNumberList(nextPayoutsText);
      const res = await solvePushFoldNative({
        stacksBb: nextStacks,
        payouts,
        sbBb: 0.5,
        bbBb: 1.0,
        anteBb: nextAnte,
        bbAnteBb: nextBbAnte,
        maxCallers: nextStacks.length === 2 ? 1 : nextMaxCallers,
        iters: nextStacks.length === 2 ? 1000 : 180,
      });
      setResult(res);
      setSelectedPusher(0);
      setSelectedCaller(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSolving(false);
    }
  }

  useEffect(() => {
    if (desktop) {
      void runSolve();
    }
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- one solve when the desktop engine appears; later solves are user-started
  }, [desktop]);

  function applyPreset(preset: PushFoldPreset) {
    const nextStacks = [...preset.stacksBb];
    const nextPayouts = preset.payouts.join(', ');
    setStacks(nextStacks);
    setPayoutsText(nextPayouts);
    setAnteBb(preset.anteBb);
    setBbAnteBb(preset.bbAnteBb);
    if (desktop) {
      void runSolve(nextStacks, nextPayouts, preset.anteBb, preset.bbAnteBb, maxCallers);
    }
  }

  function changeSeatCount(n: number) {
    const next = Array.from({ length: n }, (_, i) => stacks[i] ?? 10);
    setStacks(next);
    setSelectedPusher(0);
    setSelectedCaller(null);
  }

  // Fallback exact HU preview when running in web browser without Tauri desktop
  const webHuFallback = useMemo(() => {
    if (desktop) return null;
    const eff = Math.min(stacks[0] ?? 10, stacks[1] ?? 10);
    return lookupPushFoldRow(eff);
  }, [desktop, stacks]);

  const activeCallSpot = useMemo(() => {
    if (!result || selectedCaller === null) return null;
    return (
      result.callSpots.find(
        (c) => c.pusher === selectedPusher && c.caller === selectedCaller,
      ) ?? null
    );
  }, [result, selectedPusher, selectedCaller]);

  const activeFreqs: readonly number[] | null = useMemo(() => {
    if (!result) return null;
    if (activeCallSpot) return activeCallSpot.callFreq;
    return result.pushFreq[selectedPusher] ?? null;
  }, [result, activeCallSpot, selectedPusher]);

  const activeEvs: readonly number[] | null = useMemo(() => {
    if (!result) return null;
    if (activeCallSpot) return activeCallSpot.callEv;
    return result.pushEvDiff[selectedPusher] ?? null;
  }, [result, activeCallSpot, selectedPusher]);

  const hoveredLabel =
    result && hoveredIdx !== null ? result.handClasses[hoveredIdx] ?? null : null;
  const hoveredFreq =
    activeFreqs && hoveredIdx !== null ? activeFreqs[hoveredIdx] ?? 0 : null;
  const hoveredEv =
    activeEvs && hoveredIdx !== null ? activeEvs[hoveredIdx] ?? 0 : null;

  return (
    <div className={styles.layout}>
      <div className={styles.col}>
        <Panel
          title={loc('Push / Fold & ICM Setup', 'Настройка Пуш/Фолд и ICM', 'הגדרות פוש/פולד ו-ICM')}
          label={loc('Wave 1B Engine', 'Движок Wave 1B', 'מנוע Wave 1B')}
        >
          <div className={styles.col}>
            <div className={styles.presetRow}>
              {PRESETS.map((p) => (
                <ChipButton
                  key={p.id}
                  selected={false}
                  onToggle={() => applyPreset(p)}
                >
                  {loc(p.label[0], p.label[1], p.label[2])}
                </ChipButton>
              ))}
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                {loc('Players (2 to 9)', 'Игроки (от 2 до 9)', 'שחקנים (2 עד 9)')}
              </span>
              <div className={styles.presetRow}>
                {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                  <ChipButton
                    key={n}
                    selected={stacks.length === n}
                    onToggle={() => changeSeatCount(n)}
                  >
                    {String(n)}
                  </ChipButton>
                ))}
              </div>
            </div>

            <div className={styles.seatGrid}>
              {stacks.map((s, i) => (
                <label key={`${stacks.length}-${i}`} className={styles.field}>
                  <span className={styles.fieldLabel}>{seatLabels[i]} (bb)</span>
                  <input
                    type="number"
                    min={1}
                    max={250}
                    step={0.5}
                    className={styles.input}
                    value={s}
                    onInput={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      if (Number.isFinite(val) && val > 0) {
                        const next = [...stacks];
                        next[i] = val;
                        setStacks(next);
                      }
                    }}
                  />
                </label>
              ))}
            </div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>
                {loc(
                  'Payouts (empty = ChipEV)',
                  'Призовые (пусто = ChipEV)',
                  'פרסים (ריק = ChipEV)',
                )}
              </span>
              <input
                type="text"
                className={styles.input}
                value={payoutsText}
                placeholder="50, 30, 20"
                onInput={(e) => setPayoutsText((e.target as HTMLInputElement).value)}
              />
            </label>

            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  {loc('Per-seat ante (bb)', 'Анте на игрока (bb)', 'אנטה לשחקן (bb)')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.025}
                  className={styles.input}
                  value={anteBb}
                  onInput={(e) => setAnteBb(Math.max(0, Number((e.target as HTMLInputElement).value) || 0))}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  {loc('BB ante (bb)', 'BB-анте (bb)', 'BB אנטה (bb)')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.25}
                  className={styles.input}
                  value={bbAnteBb}
                  onInput={(e) => setBbAnteBb(Math.max(0, Number((e.target as HTMLInputElement).value) || 0))}
                />
              </label>
            </div>

            {stacks.length >= 3 && (
              <div className={styles.field}>
                <span className={styles.fieldLabel}>
                  {loc('Max callers', 'Макс. коллеров', 'מקסימום משווים')}
                </span>
                <div className={styles.presetRow}>
                  <ChipButton selected={maxCallers === 1} onToggle={() => setMaxCallers(1)}>
                    {loc('1 caller', '1 коллер', 'משווה 1')}
                  </ChipButton>
                  <ChipButton selected={maxCallers === 2} onToggle={() => setMaxCallers(2)}>
                    {loc('2 callers (side pots)', '2 коллера (сайд-поты)', '2 משווים (סייד-פוטים)')}
                  </ChipButton>
                </div>
              </div>
            )}

            <Button
              variant="primary"
              disabled={!desktop || solving}
              onClick={() => void runSolve()}
            >
              {solving
                ? loc('Solving exact Nash...', 'Расчёт точного Нэша...', 'מחשב שיווי משקל נאש...')
                : loc('Solve Push / Fold', 'Решить Пуш/Фолд', 'חשב פוש/פולד')}
            </Button>

            {error && <p className={styles.errorText}>{error}</p>}
          </div>
        </Panel>

        {result && (
          <Panel
            title={loc('Model Scope & Honesty', 'Границы модели', 'גבולות המודל')}
            label={loc('Exact within model', 'Точно в рамках модели', 'מדויק במסגרת המודל')}
          >
            <ul className={styles.assumptionsList}>
              {result.assumptions.map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <div className={styles.col}>
        {!desktop && webHuFallback && (
          <Panel
            title={loc(
              'Desktop Native Required for Multi-Player ICM',
              'Для мультиплеерного ICM нужен десктопный клиент',
              'נדרשת אפליקציית דסקטופ ל-ICM מרובה שחקנים',
            )}
            label={loc('Web Preview', 'Веб-предпросмотр', 'תצוגה מקדימה')}
          >
            <div className={styles.col}>
              <div className={styles.metaRow}>
                <Chip>{`HU ${webHuFallback.stackBb} bb ChipEV`}</Chip>
                <Chip>{`SB Jam ${formatNumber(webHuFallback.sbJamPct, { maximumFractionDigits: 1 })}%`}</Chip>
                <Chip>{`BB Call ${formatNumber(webHuFallback.bbCallPct, { maximumFractionDigits: 1 })}%`}</Chip>
              </div>
              <p className={styles.assumptionsList}>
                {loc(
                  'Open Riverline Desktop to run the native Rust 2 to 9 player Push/Fold and Malmuth-Harville ICM solver in under 300 ms.',
                  'Откройте Riverline Desktop, чтобы запускать нативный Rust-солвер пуш/фолд и ICM на 2-9 игроков менее чем за 300 мс.',
                  'פתח את Riverline Desktop כדי להריץ את פותר ה-Rust המקומי ל-2 עד 9 שחקנים ו-ICM בפחות מ-300 אלפיות שנייה.',
                )}
              </p>
            </div>
          </Panel>
        )}

        {result && (
          <>
            <Panel
              title={
                activeCallSpot
                  ? `${result.seatLabels[activeCallSpot.caller]} ${loc('Call vs', 'Колл против', 'השוואה מול')} ${result.seatLabels[activeCallSpot.pusher]} ${loc('Jam', 'Пуш', 'דחיפה')}`
                  : `${result.seatLabels[selectedPusher]} ${loc('Open Jam Range', 'Диапазон опен-пуша', 'טווח דחיפה פותחת')}`
              }
              label={
                result.isIcm
                  ? loc('Exact within model · ICM', 'Точно в модели · ICM', 'מדויק במודל · ICM')
                  : loc('Exact within model · ChipEV', 'Точно в модели · ChipEV', 'מדויק במודל · ChipEV')
              }
            >
              <div className={styles.col}>
                <div className={styles.metaRow}>
                  <Chip>
                    {`${loc('Time', 'Время', 'זמן')}: ${formatNumber(result.elapsedMs, { maximumFractionDigits: 1 })} ms`}
                  </Chip>
                  <Chip>
                    {`${loc('Exploitability', 'Эксплуатируемость', 'ניצול')}: ${formatNumber(result.exploitability, { maximumFractionDigits: 4 })} ${result.exploitabilityUnit}`}
                  </Chip>
                  {hoveredLabel && hoveredFreq !== null && hoveredEv !== null && (
                    <Chip>
                      {`${hoveredLabel}: ${formatNumber(hoveredFreq * 100, { maximumFractionDigits: 1 })}% (EV ${hoveredEv >= 0 ? '+' : ''}${formatNumber(hoveredEv, { maximumFractionDigits: 3 })})`}
                    </Chip>
                  )}
                </div>

                <div className={styles.seatSummaryGrid}>
                  {result.seatLabels.slice(0, result.numPlayers - 1).map((lbl, pIdx) => (
                    <button
                      key={lbl}
                      type="button"
                      className={cx(
                        styles.seatCard,
                        selectedPusher === pIdx && selectedCaller === null && styles.seatCardActive,
                      )}
                      onClick={() => {
                        setSelectedPusher(pIdx);
                        setSelectedCaller(null);
                      }}
                    >
                      <span className={styles.seatName}>{`${lbl} ${loc('Push', 'Пуш', 'דחיפה')}`}</span>
                      <span className={styles.seatVal}>
                        {`${formatNumber(result.pushPct[pIdx] ?? 0, { maximumFractionDigits: 1 })}%`}
                      </span>
                      <span className={styles.seatSub}>
                        {`${formatNumber(stacks[pIdx] ?? 0, { maximumFractionDigits: 1 })} bb`}
                      </span>
                    </button>
                  ))}
                </div>

                <div className={styles.presetRow}>
                  {result.callSpots
                    .filter((c) => c.pusher === selectedPusher)
                    .map((c) => (
                      <ChipButton
                        key={`${c.pusher}-${c.caller}`}
                        selected={selectedCaller === c.caller}
                        onToggle={() =>
                          setSelectedCaller(selectedCaller === c.caller ? null : c.caller)
                        }
                      >
                        {`${result.seatLabels[c.caller]} ${loc('Call', 'Колл', 'השוואה')} ${formatNumber(c.callPct, { maximumFractionDigits: 1 })}%`}
                      </ChipButton>
                    ))}
                </div>

                {activeFreqs && (
                  <div className={styles.matrixWrap}>
                    {result.handClasses.map((hc, idx) => {
                      const f = activeFreqs[idx] ?? 0;
                      const pct = Math.round(f * 100);
                      return (
                        <div
                          key={hc}
                          className={styles.cell}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                        >
                          <div
                            className={cx(
                              styles.cellFill,
                              activeCallSpot !== null && styles.cellFillCall,
                            )}
                            style={{ height: `${pct}%` }}
                          />
                          <span className={styles.cellLabel}>{hc}</span>
                          <span className={styles.cellPct}>{pct > 0 ? `${pct}` : ''}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </Panel>

            {result.isIcm && (
              <Panel
                title={loc('Malmuth-Harville Bubble Factors', 'Баббл-факторы Malmuth-Harville', 'פקטורי בועה Malmuth-Harville')}
                label={loc('Risk / Reward Multiplier', 'Множитель риска', 'מכפיל סיכון / תגמול')}
              >
                <table className={styles.bfTable}>
                  <thead>
                    <tr>
                      <th>{loc('Hero vs', 'Герой \\ Опп', 'גיבור \\ יריב')}</th>
                      {result.seatLabels.map((lbl) => (
                        <th key={lbl}>{lbl}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.seatLabels.map((rowLbl, rIdx) => (
                      <tr key={rowLbl}>
                        <th>{rowLbl}</th>
                        {result.seatLabels.map((colLbl, cIdx) => {
                          if (rIdx === cIdx) {
                            return <td key={colLbl}>-</td>;
                          }
                          const bf = result.bubbleFactors[rIdx]?.[cIdx] ?? 1.0;
                          return (
                            <td key={colLbl} className={bf >= 1.5 ? styles.bfHigh : undefined}>
                              {formatNumber(bf, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
          </>
        )}
      </div>
    </div>
  );
}
