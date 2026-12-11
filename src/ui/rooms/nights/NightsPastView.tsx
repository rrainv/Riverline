import { useRef, useState } from 'preact/hooks';
import { minorToMajorNumber } from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import type { NightsStore } from '../../../domain/nights';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { formatNightAmountText, NightAmount } from './nightsFormatters';
import styles from './NightsRoom.module.css';

interface NightsPastViewProps {
  readonly store: NightsStore;
}

export function NightsPastView({ store }: NightsPastViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const showArchived = store.showArchivedSignal.value;
  const sessions = store.sessionsSignal.value.filter(
    (s) => showArchived || !s.session.archived,
  );
  const activeId = store.activeNightSignal.value?.session.sessionId ?? null;

  const sparklinePoints = (() => {
    if (sessions.length < 2) return null;
    const chronological = [...sessions].sort((a, b) =>
      a.session.createdAt.localeCompare(b.session.createdAt),
    );
    const items = chronological.map((record) => {
      const s = record.session;
      const accRes = store.engine.sync.calculateHomeGameAccounting(s, record.transactions);
      const totalInMinor = accRes.ok ? accRes.data.totalInMinor : 0;
      const topWinner = accRes.ok
        ? accRes.data.participantResults.reduce<{ name: string; netMinor: number } | null>(
            (best, row) => {
              if (row.netMinor <= 0) return best;
              if (!best || row.netMinor > best.netMinor) {
                return { name: row.displayName, netMinor: row.netMinor };
              }
              return best;
            },
            null,
          )
        : null;
      const totalInMajor = minorToMajorNumber(totalInMinor, s.currency.minorUnit);
      return {
        sessionId: s.sessionId,
        title: s.title,
        dateLabel: s.createdAt.slice(0, 10),
        currency: s.currency,
        totalInMinor,
        totalInMajor,
        totalText: formatNightAmountText(store.engine, totalInMinor, s.currency),
        topWinnerText: topWinner
          ? `${topWinner.name} ${formatNightAmountText(store.engine, topWinner.netMinor, s.currency, { signed: true })}`
          : null,
        playerCount: s.participants.length,
        isSettled: s.status === 'completed',
      };
    });

    const maxVal = Math.max(1, ...items.map((it) => it.totalInMajor));
    const minVal = Math.min(...items.map((it) => it.totalInMajor));
    const span = Math.max(1, maxVal - minVal);
    const w = 520;
    const h = 104;
    const padX = 16;
    const padTop = 14;
    const padBottom = 16;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBottom;

    const coords = items.map((item, idx) => {
      const x = padX + (idx / Math.max(1, items.length - 1)) * innerW;
      const norm = maxVal === minVal ? 0.55 : (item.totalInMajor - minVal) / span;
      const y = padTop + (1 - norm) * innerH;
      return { ...item, x, y };
    });

    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const lastPt = coords[coords.length - 1]!;
    const firstPt = coords[0]!;
    const areaPath = `${linePath} L ${lastPt.x.toFixed(1)} ${(h - padBottom).toFixed(1)} L ${firstPt.x.toFixed(1)} ${(h - padBottom).toFixed(1)} Z`;

    return { w, h, padX, padTop, padBottom, coords, linePath, areaPath };
  })();

  const focusedPoint =
    sparklinePoints && sparklinePoints.coords.length > 0
      ? (sparklinePoints.coords[
          hoveredIdx !== null && hoveredIdx < sparklinePoints.coords.length
            ? hoveredIdx
            : sparklinePoints.coords.length - 1
        ] ?? null)
      : null;

  return (
    <Panel label={t('nights.rail.past')} title={t('nights.past.heading')}>
      <PanelSection>
        <div className={styles.inlineActionRow}>
          <ChipButton
            selected={showArchived}
            onToggle={(next) => {
              store.showArchivedSignal.value = next;
            }}
          >
            {t('nights.past.showArchived')}
          </ChipButton>
          <Button variant="primary" onClick={() => store.setCreateModalOpen(true)}>
            {t('nights.actions.newNight')}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const input = e.target as HTMLInputElement;
              const file = input.files?.[0];
              if (!file) return;
              void file.text().then((raw) => store.importNightPackJson(raw));
              input.value = '';
            }}
          />
          <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
            {t('nights.pack.importBtn')}
          </Button>
        </div>
      </PanelSection>

      {sparklinePoints && focusedPoint && (
        <PanelSection>
          <div className={styles.sparklineCard}>
            <div className={styles.sparklineHeader}>
              <div className={styles.sparklineTitleGroup}>
                <span className={styles.sectionHeading}>
                  {loc('Session Trend', 'Динамика вечеров', 'מגמת ערבים')}
                </span>
                <h3 className={styles.sparklineTitle}>
                  {loc(
                    `Table volume across ${formatNumber(sparklinePoints.coords.length)} nights`,
                    `Объём банка за ${formatNumber(sparklinePoints.coords.length)} вечеров`,
                    `נפח קופות לאורך ${formatNumber(sparklinePoints.coords.length)} ערבים`,
                  )}
                </h3>
              </div>

              <div className={styles.sparklineTooltipBar} aria-live="polite">
                <span>{focusedPoint.title}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedPoint.dateLabel}</span>
                <span aria-hidden="true">·</span>
                <span className={styles.sparklineTooltipStrong}>{focusedPoint.totalText}</span>
                {focusedPoint.topWinnerText && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{focusedPoint.topWinnerText}</span>
                  </>
                )}
              </div>
            </div>

            <div className={styles.sparklineSvgWrap} dir="ltr">
              <svg
                className={styles.sparklineSvg}
                viewBox={`0 0 ${sparklinePoints.w} ${sparklinePoints.h}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={loc(
                  'Session volume sparkline across past nights',
                  'График объёма прошлых вечеров',
                  'גרף מגמת נפח ערבים קודמים',
                )}
              >
                <defs>
                  <linearGradient id="nights-spark-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="var(--brass)" />
                    <stop offset="65%" stopColor="var(--accent)" />
                    <stop offset="100%" stopColor="var(--ok)" />
                  </linearGradient>
                  <linearGradient id="nights-spark-fill" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                  </linearGradient>
                </defs>

                <line
                  x1={sparklinePoints.padX}
                  y1={sparklinePoints.padTop}
                  x2={sparklinePoints.w - sparklinePoints.padX}
                  y2={sparklinePoints.padTop}
                  stroke="var(--line)"
                  strokeWidth="1"
                  strokeDasharray="3 4"
                />
                <line
                  x1={sparklinePoints.padX}
                  y1={sparklinePoints.h - sparklinePoints.padBottom}
                  x2={sparklinePoints.w - sparklinePoints.padX}
                  y2={sparklinePoints.h - sparklinePoints.padBottom}
                  stroke="var(--line)"
                  strokeWidth="1"
                />

                <path d={sparklinePoints.areaPath} fill="url(#nights-spark-fill)" />
                <path
                  d={sparklinePoints.linePath}
                  fill="none"
                  stroke="url(#nights-spark-stroke)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {sparklinePoints.coords.map((pt, idx) => {
                  const isFocused = focusedPoint.sessionId === pt.sessionId;
                  const tipText = `${pt.title} (${pt.dateLabel}) · ${pt.totalText}${pt.topWinnerText ? ` · ${pt.topWinnerText}` : ''}`;
                  return (
                    <g
                      key={pt.sessionId}
                      tabIndex={0}
                      role="button"
                      aria-label={tipText}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      onFocus={() => setHoveredIdx(idx)}
                      onBlur={() => setHoveredIdx(null)}
                      onClick={() => {
                        store.selectNight(pt.sessionId);
                        store.setActiveTab('ledger');
                      }}
                    >
                      <title>{tipText}</title>
                      <circle cx={pt.x} cy={pt.y} r="12" fill="transparent" />
                      <circle
                        className={styles.sparklineDot}
                        cx={pt.x}
                        cy={pt.y}
                        r={isFocused ? 5 : 3.5}
                        fill={pt.isSettled ? 'var(--ok)' : 'var(--accent)'}
                        stroke="var(--bg)"
                        strokeWidth="2"
                      />
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className={styles.sparklineAxisRow}>
              <span>{sparklinePoints.coords[0]?.dateLabel}</span>
              <span>
                {loc(
                  'Hover or tap any node to inspect or open a night',
                  'Наведите или нажмите на точку для просмотра вечера',
                  'רחפו או לחצו על נקודה לצפייה או פתיחת ערב',
                )}
              </span>
              <span>{sparklinePoints.coords[sparklinePoints.coords.length - 1]?.dateLabel}</span>
            </div>
          </div>
        </PanelSection>
      )}

      <PanelSection>
        {sessions.length === 0 ? (
          <p className={styles.mutedNote}>{t('nights.past.empty')}</p>
        ) : (
          <div className={styles.entryList}>
            {sessions.map((record) => {
              const s = record.session;
              const accRes = store.engine.sync.calculateHomeGameAccounting(
                s,
                record.transactions,
              );
              const totalInMinor = accRes.ok ? accRes.data.totalInMinor : 0;
              const statusLabel = s.archived
                ? t('nights.status.archived')
                : s.status === 'completed'
                  ? t('nights.status.settled')
                  : t('nights.status.active');

              return (
                <div key={s.sessionId} className={styles.handCardRow}>
                  <div className={styles.handCardMeta}>
                    <span className={styles.handCardTitle}>{s.title}</span>
                    <span className={styles.handCardSub}>
                      {t('nights.past.rowMeta', {
                        players: s.participants.length,
                        status: statusLabel,
                        hands: record.linkedHands.length,
                      })}
                      {' · '}
                      <NightAmount
                        engine={store.engine}
                        amountMinor={totalInMinor}
                        currency={s.currency}
                      />
                    </span>
                  </div>
                  <div className={styles.inlineActionRow}>
                    {s.sessionId === activeId && s.status === 'active' && (
                      <Chip>{t('nights.status.active')}</Chip>
                    )}
                    <Button
                      variant="secondary"
                      onClick={() => {
                        store.selectNight(s.sessionId);
                        store.setActiveTab('ledger');
                      }}
                    >
                      {t('nights.past.open')}
                    </Button>
                    {s.status === 'completed' && (
                      <Button
                        variant="secondary"
                        onClick={() => void store.archiveNight(s.sessionId, !s.archived)}
                      >
                        {s.archived
                          ? t('nights.actions.restoreNight')
                          : t('nights.actions.archiveNight')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PanelSection>
    </Panel>
  );
}
