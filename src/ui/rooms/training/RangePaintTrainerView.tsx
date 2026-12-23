import { useMemo, useRef, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  createStrategyContext,
  lookupBbaPushFoldRow,
  PREFLOP_MATRIX_RANKS,
  querySpotBaselineRegistry,
} from '../../../engine-api';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import styles from './RangePaintTrainerView.module.css';
import room from './TrainingRoom.module.css';

type PaintSpotId = 'utg_100' | 'co_100' | 'btn_100' | 'sb_100' | 'btn_10bb_jam' | 'sb_15bb_jam';

interface PaintSpotSpec {
  readonly id: PaintSpotId;
  readonly label: () => string;
  readonly prompt: () => string;
  readonly tier: 'verified' | 'estimated';
  readonly tierDetail: () => string;
  readonly loadBaseline: () => ReadonlySet<string>;
}

function combosForClass(hc: string): number {
  if (hc.length === 2) return 6;
  return hc.endsWith('s') ? 4 : 12;
}

function familyOf(hc: string): 'pairs' | 'suited_aces' | 'broadway' | 'suited_conn' | 'other' {
  if (hc.length === 2) return 'pairs';
  const r1 = hc[0]!;
  const r2 = hc[1]!;
  const suited = hc.endsWith('s');
  const broadway = 'AKQJT';
  if (suited && r1 === 'A') return 'suited_aces';
  if (broadway.includes(r1) && broadway.includes(r2)) return 'broadway';
  const i1 = PREFLOP_MATRIX_RANKS.indexOf(r1 as (typeof PREFLOP_MATRIX_RANKS)[number]);
  const i2 = PREFLOP_MATRIX_RANKS.indexOf(r2 as (typeof PREFLOP_MATRIX_RANKS)[number]);
  if (suited && Math.abs(i1 - i2) <= 2) return 'suited_conn';
  return 'other';
}

function loadRfiBaseline(position: 'UTG' | 'CO' | 'BTN' | 'SB'): ReadonlySet<string> {
  const ctx = createStrategyContext({
    tableSize: 6,
    stackDepthBb: 100,
    decisionFamily: 'preflop_rfi',
    position,
  });
  const res = querySpotBaselineRegistry(ctx, 'standard');
  const out = new Set<string>();
  const freqs = res.row?.frequencies ?? {};
  for (const [hc, mix] of Object.entries(freqs)) {
    if ((mix.raise ?? 0) + (mix.call ?? 0) >= 0.5) {
      out.add(hc);
    }
  }
  return out;
}

function loadPushFoldBaseline(position: 'BTN' | 'SB', stackBb: number): ReadonlySet<string> {
  const row = lookupBbaPushFoldRow(position, stackBb);
  const out = new Set<string>();
  for (const [hc, freq] of Object.entries(row.jamFreqByClass)) {
    if (freq >= 0.5) out.add(hc);
  }
  return out;
}

/** Set by the Play hub so the trainer opens on the chosen chart. */
let requestedSpot: PaintSpotId | null = null;

export function openPaintSpot(id: PaintSpotId) {
  requestedSpot = id;
}

export const PAINT_SPOTS: readonly PaintSpotSpec[] = [
  {
    id: 'btn_100',
    label: () => 'BTN RFI · 100bb',
    prompt: () =>
      loc(
        'Paint your 6-max Button first-in opening range at 100 bb.',
        'Закрасьте диапазон открытия с Баттона (6-макс, 100 bb).',
        'צבע את טווח הפתיחה שלך מהכפתור (6-מקס, 100 bb).',
      ),
    tier: 'estimated',
    tierDetail: () => loc('6-max, 100 bb opening ranges', '6-max, 100 bb, диапазоны открытия', '6-max, 100 bb, טווחי פתיחה'),
    loadBaseline: () => loadRfiBaseline('BTN'),
  },
  {
    id: 'co_100',
    label: () => 'CO RFI · 100bb',
    prompt: () =>
      loc(
        'Paint your 6-max Cutoff first-in opening range at 100 bb.',
        'Закрасьте диапазон открытия с Катоффа (6-макс, 100 bb).',
        'צבע את טווח הפתיחה שלך מהקאטאוף (6-מקס, 100 bb).',
      ),
    tier: 'estimated',
    tierDetail: () => loc('6-max, 100 bb opening ranges', '6-max, 100 bb, диапазоны открытия', '6-max, 100 bb, טווחי פתיחה'),
    loadBaseline: () => loadRfiBaseline('CO'),
  },
  {
    id: 'utg_100',
    label: () => 'UTG RFI · 100bb',
    prompt: () =>
      loc(
        'Paint your 6-max UTG first-in opening range at 100 bb.',
        'Закрасьте диапазон открытия с UTG (6-макс, 100 bb).',
        'צבע את טווח הפתיחה שלך מ-UTG (6-מקס, 100 bb).',
      ),
    tier: 'estimated',
    tierDetail: () => loc('6-max, 100 bb opening ranges', '6-max, 100 bb, диапазоны открытия', '6-max, 100 bb, טווחי פתיחה'),
    loadBaseline: () => loadRfiBaseline('UTG'),
  },
  {
    id: 'sb_100',
    label: () => 'SB RFI · 100bb',
    prompt: () =>
      loc(
        'Paint your 6-max Small Blind opening range (folded to SB) at 100 bb.',
        'Закрасьте диапазон открытия с Малого Блайнда (100 bb).',
        'צבע את טווח הפתיחה שלך מהסמול בליינד (100 bb).',
      ),
    tier: 'estimated',
    tierDetail: () => loc('6-max, 100 bb opening ranges', '6-max, 100 bb, диапазоны открытия', '6-max, 100 bb, טווחי פתיחה'),
    loadBaseline: () => loadRfiBaseline('SB'),
  },
  {
    id: 'btn_10bb_jam',
    label: () => 'BTN Jam · 10bb BBA',
    prompt: () =>
      loc(
        'Paint the BB-ante Push/Fold jamming range from the Button at 10 bb.',
        'Закрасьте диапазон пуша с Баттона на 10 bb (BB-анте).',
        'צבע את טווח הדחיפה מהכפתור ב-10 bb (BB-אנטה).',
      ),
    tier: 'verified',
    tierDetail: () => loc('solved to 0.001 bb', 'решено с точностью 0.001 bb', 'נפתר בדיוק של 0.001 bb'),
    loadBaseline: () => loadPushFoldBaseline('BTN', 10),
  },
  {
    id: 'sb_15bb_jam',
    label: () => 'SB Jam · 15bb BBA',
    prompt: () =>
      loc(
        'Paint the BB-ante Push/Fold jamming range from the Small Blind at 15 bb.',
        'Закрасьте диапазон пуша с Малого Блайнда на 15 bb (BB-анте).',
        'צבע את טווח הדחיפה מהסמול בליינד ב-15 bb (BB-אנטה).',
      ),
    tier: 'verified',
    tierDetail: () => loc('solved to 0.001 bb', 'решено с точностью 0.001 bb', 'נפתר בדיוק של 0.001 bb'),
    loadBaseline: () => loadPushFoldBaseline('SB', 15),
  },
];

export function RangePaintTrainerView({ onBack }: { readonly onBack?: () => void } = {}) {
  const [spotId, setSpotId] = useState<PaintSpotId>(() => {
    const first = requestedSpot ?? 'btn_100';
    requestedSpot = null;
    return first;
  });
  const [painted, setPainted] = useState<ReadonlySet<string>>(() => new Set());
  const [graded, setGraded] = useState(false);
  const dragModeRef = useRef<'paint' | 'erase' | null>(null);

  const spot = PAINT_SPOTS.find((s) => s.id === spotId) ?? PAINT_SPOTS[0]!;
  const baseline = useMemo(() => spot.loadBaseline(), [spot]);

  const allClasses = useMemo(() => {
    const list: string[] = [];
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const r1 = PREFLOP_MATRIX_RANKS[r]!;
        const r2 = PREFLOP_MATRIX_RANKS[c]!;
        list.push(r === c ? `${r1}${r2}` : r < c ? `${r1}${r2}s` : `${r2}${r1}o`);
      }
    }
    return list;
  }, []);

  const paintedCombos = useMemo(() => {
    let total = 0;
    for (const hc of painted) total += combosForClass(hc);
    return total;
  }, [painted]);

  const gradeStats = useMemo(() => {
    if (!graded) return null;
    let matchCombos = 0;
    let missedCombos = 0;
    let overCombos = 0;
    let baselineCombos = 0;
    const families: Record<
      'pairs' | 'suited_aces' | 'broadway' | 'suited_conn' | 'other',
      { match: number; total: number; over: number }
    > = {
      pairs: { match: 0, total: 0, over: 0 },
      suited_aces: { match: 0, total: 0, over: 0 },
      broadway: { match: 0, total: 0, over: 0 },
      suited_conn: { match: 0, total: 0, over: 0 },
      other: { match: 0, total: 0, over: 0 },
    };

    for (const hc of allClasses) {
      const w = combosForClass(hc);
      const inBase = baseline.has(hc);
      const inUser = painted.has(hc);
      const fam = families[familyOf(hc)];
      if (inBase) {
        baselineCombos += w;
        fam.total += 1;
        if (inUser) {
          matchCombos += w;
          fam.match += 1;
        } else {
          missedCombos += w;
        }
      } else if (inUser) {
        overCombos += w;
        fam.over += 1;
      }
    }

    const union = matchCombos + missedCombos + overCombos;
    const accuracyPct = union > 0 ? Math.round((matchCombos / union) * 100) : 100;
    const recallPct = baselineCombos > 0 ? Math.round((matchCombos / baselineCombos) * 100) : 100;
    const precisionPct =
      matchCombos + overCombos > 0
        ? Math.round((matchCombos / (matchCombos + overCombos)) * 100)
        : 100;

    return {
      matchCombos,
      missedCombos,
      overCombos,
      baselineCombos,
      accuracyPct,
      recallPct,
      precisionPct,
      families,
    };
  }, [graded, allClasses, baseline, painted]);

  const applyCell = (hc: string, mode: 'paint' | 'erase') => {
    if (graded) return;
    setPainted((prev) => {
      const has = prev.has(hc);
      if (mode === 'paint' && has) return prev;
      if (mode === 'erase' && !has) return prev;
      const next = new Set(prev);
      if (mode === 'paint') next.add(hc);
      else next.delete(hc);
      return next;
    });
  };

  const toggleFamilyPreset = (filterFn: (hc: string) => boolean) => {
    if (graded) return;
    const targets = allClasses.filter(filterFn);
    setPainted((prev) => {
      const allSelected = targets.every((hc) => prev.has(hc));
      const next = new Set(prev);
      for (const hc of targets) {
        if (allSelected) next.delete(hc);
        else next.add(hc);
      }
      return next;
    });
  };

  const switchSpot = (nextId: PaintSpotId) => {
    setSpotId(nextId);
    setPainted(new Set());
    setGraded(false);
  };

  const familyLabels: Record<'pairs' | 'suited_aces' | 'broadway' | 'suited_conn' | 'other', string> = {
    pairs: loc('Pocket pairs', 'Карманные пары', 'זוגות'),
    suited_aces: loc('Suited Aces', 'Одномастные тузы', 'אסים מאותו צבע'),
    broadway: loc('Broadway', 'Бродвей', 'ברודוויי'),
    suited_conn: loc('Suited connectors', 'Одномастные коннекторы', 'קונקטורים מאותו צבע'),
    other: loc('Other offsuit / suited', 'Остальные', 'אחרים'),
  };

  return (
    <div
      className={`${styles.wrap} ${room.screen}`}
      onPointerUp={() => {
        dragModeRef.current = null;
      }}
      onPointerLeave={() => {
        dragModeRef.current = null;
      }}
    >
      <Panel
        label={loc('Memory Drill · 13×13 Matrix', 'Тренировка памяти · Матрица 13×13', 'תרגול זיכרון · מטריצת 13×13')}
        title={loc('Paint-the-Matrix Range Trainer', 'Тренажёр рисования диапазонов', 'מאמן צביעת טווחים')}
        tier={{ tier: spot.tier, detail: spot.tierDetail() }}
      >
        <div className={styles.wrap}>
          <div className={styles.layout}>
            <div className={styles.wrap}>
              <div
                className={styles.matrix}
                dir="ltr"
                role="grid"
                aria-label={loc('Preflop 13x13 range paint grid', 'Матрица диапазона 13x13', 'מטריצת טווח 13x13')}
              >
                {allClasses.map((hc) => {
                  const isPainted = painted.has(hc);
                  const isBase = baseline.has(hc);
                  const stateClass = graded
                    ? isPainted && isBase
                      ? styles.cellMatch
                      : !isPainted && isBase
                        ? styles.cellMissed
                        : isPainted && !isBase
                          ? styles.cellOver
                          : undefined
                    : isPainted
                      ? styles.cellPainted
                      : undefined;
                  return (
                    <button
                      key={hc}
                      type="button"
                      className={cx(styles.cell, stateClass)}
                      aria-pressed={isPainted}
                      onPointerDown={(e) => {
                        if (graded) return;
                        e.preventDefault();
                        const mode = isPainted ? 'erase' : 'paint';
                        dragModeRef.current = mode;
                        applyCell(hc, mode);
                      }}
                      onPointerEnter={() => {
                        if (dragModeRef.current) {
                          applyCell(hc, dragModeRef.current);
                        }
                      }}
                    >
                      {hc}
                    </button>
                  );
                })}
              </div>

              {graded && (
                <div className={styles.legendRow}>
                  <span className={styles.legendItem}>
                    <span className={cx(styles.swatch, styles.swatchMatch)} />
                    {loc('Matched baseline', 'Совпало с базой', 'תואם בסיס')}
                  </span>
                  <span className={styles.legendItem}>
                    <span className={cx(styles.swatch, styles.swatchMissed)} />
                    {loc('Missed (in baseline)', 'Пропущено (есть в базе)', 'חסר (קיים בבסיס)')}
                  </span>
                  <span className={styles.legendItem}>
                    <span className={cx(styles.swatch, styles.swatchOver)} />
                    {loc('Over-painted (fold)', 'Лишнее (фолд)', 'עודף (קיפול)')}
                  </span>
                </div>
              )}

            </div>

            <div className={styles.wrap}>
          <div className={styles.topBar}>
            <div className={styles.chipRow}>
              {onBack && (
                <Button variant="secondary" onClick={onBack}>
                  {loc('← Back', '← Назад', 'חזרה →')}
                </Button>
              )}
              {PAINT_SPOTS.map((sp) => (
                <ChipButton
                  key={sp.id}
                  selected={sp.id === spotId}
                  onToggle={() => switchSpot(sp.id)}
                >
                  <PokerNotation>{sp.label()}</PokerNotation>
                </ChipButton>
              ))}
            </div>
            <Chip>
              <PokerNotation>
                {`${paintedCombos} / 1326 (${((paintedCombos / 1326) * 100).toFixed(1)}%)`}
              </PokerNotation>
            </Chip>
          </div>

          <p className={styles.coachText}>{spot.prompt()}</p>

              <div className={styles.chipRow}>
                <Button
                  variant="secondary"
                  disabled={graded}
                  onClick={() => toggleFamilyPreset((hc) => hc.length === 2)}
                >
                  {loc('Toggle pairs', 'Все пары', 'כל הזוגות')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={graded}
                  onClick={() => toggleFamilyPreset((hc) => hc.startsWith('A') && hc.endsWith('s'))}
                >
                  {loc('Toggle Axs', 'Все Axs', 'כל Axs')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={graded}
                  onClick={() =>
                    toggleFamilyPreset(
                      (hc) => 'AKQJT'.includes(hc[0]!) && 'AKQJT'.includes(hc[1]!) && hc.length === 3,
                    )
                  }
                >
                  {loc('Toggle Broadway', 'Бродвей', 'ברודוויי')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPainted(new Set());
                    setGraded(false);
                  }}
                >
                  {loc('Clear grid', 'Очистить', 'נקה לוח')}
                </Button>
              </div>

              <div className={styles.chipRow}>
                {!graded ? (
                  <Button
                    variant="primary"
                    disabled={painted.size === 0}
                    onClick={() => {
                      playTableSound('confirm');
                      setGraded(true);
                    }}
                  >
                    {loc('Grade my range', 'Проверить диапазон', 'בדוק את הטווח')}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => {
                      setPainted(new Set());
                      setGraded(false);
                    }}
                  >
                    {loc('Try again', 'Попробовать снова', 'נסה שוב')}
                  </Button>
                )}
              </div>
              {gradeStats ? (
                <>
                  <FactTileRow columns={2}>
                    <FactTile
                      label={loc('Range match', 'Точность', 'התאמת טווח')}
                      value={gradeStats.accuracyPct}
                      decimals={0}
                      unit="%"
                      instant
                    />
                    <FactTile
                      label={loc('Baseline size', 'Размер базы', 'גודל הבסיס')}
                      value={(gradeStats.baselineCombos / 1326) * 100}
                      decimals={1}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                  <div className={styles.coachRow}>
                    <Lamp mood={gradeStats.accuracyPct >= 80 ? 'approving' : 'curious'} size={44} />
                    <p className={styles.coachText}>
                      {gradeStats.accuracyPct >= 85
                        ? loc(
                            `Sharp memory (${gradeStats.accuracyPct}% overlap). You caught ${gradeStats.recallPct}% of the baseline combos with ${gradeStats.overCombos} extra combos.`,
                            `Отличная память (${gradeStats.accuracyPct}% совпадения). Покрыто ${gradeStats.recallPct}% базы, лишних комб: ${gradeStats.overCombos}.`,
                            `זיכרון חד (${gradeStats.accuracyPct}% התאמה). כיסית ${gradeStats.recallPct}% מקומבואים של הבסיס עם ${gradeStats.overCombos} קומבואים עודפים.`,
                          )
                        : gradeStats.overCombos > gradeStats.missedCombos
                          ? loc(
                              `A bit too loose (${gradeStats.overCombos} over-painted combos vs ${gradeStats.missedCombos} missed). Trim the coral cells on the border.`,
                              `Немного широко (лишних комб: ${gradeStats.overCombos}, пропущено: ${gradeStats.missedCombos}). Уберите коралловые руки на границе.`,
                              `קצת רחב מדי (${gradeStats.overCombos} קומבואים עודפים מול ${gradeStats.missedCombos} חסרים). צמצם את התאים האדומים בגבול.`,
                            )
                          : loc(
                              `A bit too tight (${gradeStats.missedCombos} missed combos vs ${gradeStats.overCombos} over-painted). Add back the amber border hands.`,
                              `Немного тайтово (пропущено комб: ${gradeStats.missedCombos}, лишних: ${gradeStats.overCombos}). Добавьте янтарные руки на границе.`,
                              `קצת הדוק מדי (${gradeStats.missedCombos} קומבואים חסרים מול ${gradeStats.overCombos} עודפים). הוסף את הידיים הצהובות בגבול.`,
                            )}
                    </p>
                  </div>

                  <PanelSection label={loc('Score by hand family', 'Оценка по группам рук', 'ניקוד לפי קבוצת ידיים')}>
                    <div className={styles.familyList}>
                      {(
                        ['pairs', 'suited_aces', 'broadway', 'suited_conn', 'other'] as const
                      ).map((famKey) => {
                        const f = gradeStats.families[famKey];
                        return (
                          <div key={famKey} className={styles.familyRow}>
                            <span>{familyLabels[famKey]}</span>
                            <span className={styles.familyMeta}>
                              <PokerNotation>
                                {`${formatNumber(f.match, { maximumFractionDigits: 0 })}/${formatNumber(f.total, { maximumFractionDigits: 0 })}${f.over > 0 ? ` (+${f.over} over)` : ''}`}
                              </PokerNotation>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </PanelSection>
                </>
              ) : (
                <div className={styles.coachRow}>
                  <Lamp mood="speaking" size={44} />
                  <p className={styles.coachText}>
                    {loc(
                      'Click and drag across the 13×13 grid to paint every hand you would play in this spot, then hit Grade my range.',
                      'Зажмите и проведите по матрице 13×13, чтобы выделить руки для этого спота, затем нажмите «Проверить диапазон».',
                      'לחץ וגרור על המטריצה 13×13 כדי לצבוע את הידיים שתשחק במצב הזה, ואז לחץ על «בדוק את הטווח».',
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
}
