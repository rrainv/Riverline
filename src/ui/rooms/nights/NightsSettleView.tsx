import { useState } from 'preact/hooks';
import { minorToMajorNumber, type HomeGameTransfer } from '../../../engine-api';
import { loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import type { NightsStore } from '../../../domain/nights';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { FactTile } from '../../kit/fact-tile/FactTile';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import { formatNightAmountText, majorDecimals, NightAmount } from './nightsFormatters';
import { NightsEmptyState } from './NightsEmptyState';
import styles from './NightsRoom.module.css';

interface NightsSettleViewProps {
  readonly store: NightsStore;
  readonly onOpenHandInReview: (handObjectId: string) => void;
  readonly onGoHands: () => void;
}

export function NightsSettleView({
  store,
  onOpenHandInReview,
  onGoHands,
}: NightsSettleViewProps) {
  const [showReceiptNames, setShowReceiptNames] = useState(true);
  const [showReceiptAmounts, setShowReceiptAmounts] = useState(true);
  const [showReceiptHands, setShowReceiptHands] = useState(false);
  const [receiptCopied, setReceiptCopied] = useState(false);
  const [receiptPngStatus, setReceiptPngStatus] = useState<string | null>(null);
  const [transfersCopied, setTransfersCopied] = useState(false);
  const [settleMode, setSettleMode] = useState<'fewest' | 'banker'>('fewest');
  const [bankerPlayerId, setBankerPlayerId] = useState<string>('');
  const [reconcileMode, setReconcileMode] = useState<'assign_player' | 'split_even'>('assign_player');
  const [reconcilePlayerId, setReconcilePlayerId] = useState<string>('');

  const night = store.activeNightSignal.value;
  const acc = store.activeAccountingSignal.value;
  const readiness = store.settleReadinessSignal.value;
  const settlement = store.settlementSignal.value;
  const summary = store.morningSummarySignal.value;

  if (!night || !acc || !readiness || !summary) {
    return <NightsEmptyState store={store} />;
  }

  const currency = night.session.currency;
  const isBalanced = readiness.ok;
  const isSettled =
    night.session.status === 'completed' ||
    (!readiness.ok && readiness.reason === 'already_settled');
  const isSettledOrBalanced = isBalanced || isSettled;
  const canSettle = isBalanced && !isSettled;
  const pendingNames = acc.participantResults
    .filter((p) => p.status !== 'cashed_out')
    .map((p) => p.displayName);

  const effectiveBanker =
    night.session.participants.find((p) => p.playerId === bankerPlayerId) ??
    night.session.participants[0] ??
    null;

  const bankerTransfers: HomeGameTransfer[] = [];
  if (isSettledOrBalanced && effectiveBanker) {
    for (const r of acc.participantResults) {
      if (r.playerId === effectiveBanker.playerId || r.netMinor === 0) continue;
      if (r.netMinor < 0) {
        bankerTransfers.push({
          fromPlayerId: r.playerId,
          fromName: r.displayName,
          toPlayerId: effectiveBanker.playerId,
          toName: effectiveBanker.displayName,
          amountMinor: -r.netMinor,
        });
      } else {
        bankerTransfers.push({
          fromPlayerId: effectiveBanker.playerId,
          fromName: effectiveBanker.displayName,
          toPlayerId: r.playerId,
          toName: r.displayName,
          amountMinor: r.netMinor,
        });
      }
    }
  }

  const activeTransfers: readonly HomeGameTransfer[] =
    settleMode === 'banker' ? bankerTransfers : (settlement?.transfers ?? []);

  const badgeText = settlement
    ? t('nights.settle.transferCount', { count: activeTransfers.length })
    : t('nights.settle.waitingBadge');

  const blockedMessage =
    isSettledOrBalanced
      ? null
      : readiness.reason === 'pending_cashout'
        ? t('nights.settle.blockedPending', { names: pendingNames.join(', ') })
        : tNodes('nights.settle.blockedImbalance', {
            diff: (
              <NightAmount
                engine={store.engine}
                amountMinor={Math.abs(readiness.balanceMinor)}
                currency={currency}
              />
            ),
          });

  const decimals = majorDecimals(summary.totalInMinor, currency.minorUnit);

  const participantNameById = new Map<string, string>();
  night.session.participants.forEach((p, idx) => {
    participantNameById.set(
      p.playerId,
      showReceiptNames ? p.displayName : t('nights.receipt.anonPlayer', { index: idx + 1 }),
    );
  });

  const dateStamp = night.session.createdAt.slice(0, 10);
  const receiptLines: string[] = [
    `${night.session.title} · ${dateStamp} · ${t('nights.receipt.heading')}`,
  ];
  const trimmedSessionNote = (night.sessionNote ?? '').trim();
  if (showReceiptNames && trimmedSessionNote) {
    receiptLines.push(trimmedSessionNote);
  }

  if (!isSettledOrBalanced) {
    const diffRes = store.engine.sync.formatHomeGameAmount(
      Math.abs(readiness.balanceMinor),
      currency,
    );
    const diffStr = diffRes.ok ? diffRes.data : String(Math.abs(readiness.balanceMinor));
    receiptLines.push(
      readiness.reason === 'pending_cashout'
        ? t('nights.settle.blockedPending', { names: pendingNames.join(', ') })
        : `${t('nights.settle.blockedTitle')}: ${diffStr}`,
    );
  } else {
    if (showReceiptAmounts && summary.standings.length > 0) {
      const netParts = summary.standings.map((row) => {
        const name = participantNameById.get(row.playerId) ?? row.displayName;
        const res = store.engine.sync.formatHomeGameAmount(Math.abs(row.netMinor), currency);
        const amt = res.ok ? res.data : String(Math.abs(row.netMinor));
        const sign = row.netMinor > 0 ? '+' : row.netMinor < 0 ? '−' : '';
        return `${name} ${sign}${amt}`;
      });
      receiptLines.push(netParts.join(' · '));
    }

    const transfers = activeTransfers;
    if (transfers.length === 0) {
      receiptLines.push(t('nights.settle.evenLine'));
    } else {
      for (const tr of transfers) {
        const from = participantNameById.get(tr.fromPlayerId) ?? tr.fromName;
        const to = participantNameById.get(tr.toPlayerId) ?? tr.toName;
        if (showReceiptAmounts) {
          const res = store.engine.sync.formatHomeGameAmount(tr.amountMinor, currency);
          const amountStr = res.ok ? res.data : String(tr.amountMinor);
          receiptLines.push(`${from} → ${to}: ${amountStr}`);
        } else {
          receiptLines.push(`${from} → ${to}`);
        }
      }
    }

    if (showReceiptHands && night.linkedHands.length > 0) {
      const handsById = store.savedHandsByIdSignal.value;
      for (const ref of night.linkedHands.slice(0, 3)) {
        const rec = handsById[ref.handObjectId];
        const handLabel = rec?.factTitle ?? ref.shorthandSummary ?? ref.handObjectId;
        receiptLines.push(handLabel);
      }
    }
  }

  const receiptText = receiptLines.join('\n');

  const handleCopySettlementReceipt = () => {
    const transferLines = activeTransfers.map((tr) => {
      const res = store.engine.sync.formatHomeGameAmount(tr.amountMinor, currency);
      const amt = res.ok
        ? res.data
        : formatNightAmountText(store.engine, tr.amountMinor, currency);
      return loc(
        `${tr.fromName} pays ${tr.toName}: ${amt}`,
        `${tr.fromName} переводит ${tr.toName}: ${amt}`,
        `${tr.fromName} משלם ל-${tr.toName}: ${amt}`,
      );
    });
    const footer = loc(
      'Balanced via Riverline',
      'Сбалансировано в Riverline',
      'מאוזן דרך Riverline',
    );
    const formatted = [`${night.session.title} · ${dateStamp}`, ...transferLines, footer].join('\n');
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(formatted).catch(() => {});
    }
    setTransfersCopied(true);
    window.setTimeout(() => setTransfersCopied(false), 2200);
  };

  const handleCopyReceipt = () => {
    void navigator.clipboard?.writeText?.(receiptText)?.catch(() => {});
    setReceiptCopied(true);
  };

  const handleDownloadReceipt = () => {
    const blob = new Blob([receiptText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'riverline-receipt.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.mainGrid}>
      <div className={styles.column}>
        <Panel
          label={t('nights.rail.settle')}
          title={t('nights.settle.heading')}
          tier={{ tier: 'exact', detail: badgeText }}
        >
          {settlement ? (
            <PanelSection>
              <div className={styles.settleListHeader}>
                <div className={styles.captureChipRow}>
                  <ChipButton
                    selected={settleMode === 'fewest'}
                    onToggle={() => setSettleMode('fewest')}
                  >
                    {t('nights.settle.modeFewest')}
                  </ChipButton>
                  <ChipButton
                    selected={settleMode === 'banker'}
                    onToggle={() => setSettleMode('banker')}
                  >
                    {t('nights.settle.modeBanker')}
                  </ChipButton>
                </div>
                {activeTransfers.length > 0 && (
                  <Button
                    variant="secondary"
                    confirmed={transfersCopied}
                    onClick={handleCopySettlementReceipt}
                  >
                    {transfersCopied
                      ? loc('Copied!', 'Скопировано!', 'הועתק!')
                      : loc(
                          'Copy settlement receipt',
                          'Скопировать расчёт',
                          'העתק קבלת התחשבנות',
                        )}
                  </Button>
                )}
              </div>
              {settleMode === 'banker' && effectiveBanker && (
                <div className={styles.captureChipRow}>
                  <span className={styles.mutedNote}>{t('nights.settle.bankerLabel')}:</span>
                  {night.session.participants.map((p) => (
                    <ChipButton
                      key={p.playerId}
                      selected={effectiveBanker.playerId === p.playerId}
                      onToggle={() => setBankerPlayerId(p.playerId)}
                    >
                      {p.displayName}
                    </ChipButton>
                  ))}
                </div>
              )}
              {activeTransfers.length === 0 ? (
                <p className={styles.mutedNote}>{t('nights.settle.evenLine')}</p>
              ) : (
                <div className={styles.entryList}>
                  {activeTransfers.map((tr) => (
                    <div
                      key={`${tr.fromPlayerId}-${tr.toPlayerId}`}
                      className={styles.transferRow}
                    >
                      <span className={styles.transferLine}>
                        {tNodes('nights.settle.paysLine', {
                          from: <strong>{tr.fromName}</strong>,
                          to: <strong>{tr.toName}</strong>,
                        })}
                      </span>
                      <span className={styles.transferAmount}>
                        <NightAmount
                          engine={store.engine}
                          amountMinor={tr.amountMinor}
                          currency={currency}
                        />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </PanelSection>
          ) : (
            <PanelSection label={t('nights.settle.blockedTitle')}>
              <p className={styles.errorNote}>{blockedMessage}</p>
              {!readiness.ok && readiness.reason !== 'pending_cashout' && !isSettled && (() => {
                const cashedOutPlayers = acc.participantResults.filter(
                  (p) => p.status === 'cashed_out',
                );
                const selectedPlayerId =
                  cashedOutPlayers.find((p) => p.playerId === reconcilePlayerId)?.playerId ??
                  cashedOutPlayers[0]?.playerId ??
                  '';
                return cashedOutPlayers.length > 0 ? (
                  <div className={styles.controlStack}>
                    <div className={styles.inlineActionRow}>
                      <ChipButton
                        selected={reconcileMode === 'assign_player'}
                        onToggle={() => setReconcileMode('assign_player')}
                      >
                        {t('nights.reconcile.modeAssign')}
                      </ChipButton>
                      <ChipButton
                        selected={reconcileMode === 'split_even'}
                        onToggle={() => setReconcileMode('split_even')}
                      >
                        {t('nights.reconcile.modeSplit')}
                      </ChipButton>
                    </div>
                    {reconcileMode === 'assign_player' && (
                      <div className={styles.inlineActionRow}>
                        {cashedOutPlayers.map((p) => (
                          <ChipButton
                            key={p.playerId}
                            selected={selectedPlayerId === p.playerId}
                            onToggle={() => setReconcilePlayerId(p.playerId)}
                          >
                            {p.displayName}
                          </ChipButton>
                        ))}
                      </div>
                    )}
                    <div className={styles.inlineActionRow}>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          void store.reconcileDiscrepancy(
                            reconcileMode,
                            reconcileMode === 'assign_player' ? selectedPlayerId : undefined,
                          )
                        }
                      >
                        {reconcileMode === 'assign_player'
                          ? t('nights.reconcile.applyAssign')
                          : t('nights.reconcile.applySplit')}
                      </Button>
                    </div>
                    <p className={styles.mutedNote}>{t('nights.reconcile.auditHint')}</p>
                  </div>
                ) : null;
              })()}
            </PanelSection>
          )}

          <PanelSection>
            <div className={styles.inlineActionRow}>
              {isSettled ? (
                <>
                  <Chip>{t('nights.status.settled')}</Chip>
                  <Button
                    variant="secondary"
                    onClick={() => void store.reopenActiveNight()}
                  >
                    {t('nights.actions.reopenNight')}
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  disabled={!canSettle}
                  onClick={() => void store.settleActiveNight()}
                >
                  {t('nights.actions.settleNight')}
                </Button>
              )}
            </div>
            <p className={styles.mutedNote}>{t('nights.settle.auditNote')}</p>
          </PanelSection>
        </Panel>
      </div>

      <div className={styles.column}>
        <Panel
          label={night.session.title}
          title={t('nights.summary.heading')}
          tier={
            isSettledOrBalanced
              ? { tier: 'exact', detail: t('nights.summary.tierDetail') }
              : { tier: 'unavailable', detail: t('nights.settle.waitingBadge') }
          }
        >
          <PanelSection>
            <div className={styles.factGrid}>
              <FactTile
                label={t('nights.summary.totalIn')}
                value={minorToMajorNumber(summary.totalInMinor, currency.minorUnit)}
                decimals={decimals}
                unit={currency.label}
                unitPosition={currency.unitPreset === 'ils' ? 'prefix' : 'suffix'}
              />
              <FactTile
                label={t('nights.summary.players')}
                value={summary.playerCount}
                decimals={0}
              />
              <FactTile
                label={t('nights.summary.transfers')}
                value={activeTransfers.length}
                decimals={0}
                tier="exact"
              />
            </div>
          </PanelSection>

          {summary.largestWinner && (
            <PanelSection>
              <p className={styles.mutedNote}>
                {tNodes('nights.summary.largestNet', {
                  name: <strong>{summary.largestWinner.displayName}</strong>,
                  amount: (
                    <NightAmount
                      engine={store.engine}
                      amountMinor={summary.largestWinner.netMinor}
                      currency={currency}
                      signed={true}
                    />
                  ),
                })}
              </p>
            </PanelSection>
          )}

          <PanelSection label={t('nights.summary.standingsHeading')}>
            <div className={styles.entryList}>
              {summary.standings.map((row) => (
                <div key={row.playerId} className={styles.standingRow}>
                  <span className={styles.standingInfo}>
                    <strong>{row.displayName}</strong>
                    <span className={styles.playerMeta}>
                      <NightAmount
                        engine={store.engine}
                        amountMinor={row.totalInMinor}
                        currency={currency}
                      />
                      {' → '}
                      <NightAmount
                        engine={store.engine}
                        amountMinor={row.totalOutMinor}
                        currency={currency}
                      />
                    </span>
                  </span>
                  <span
                    className={cx(
                      styles.playerNet,
                      row.netMinor > 0 && styles.playerNetPositive,
                      row.netMinor < 0 && styles.playerNetNegative,
                    )}
                  >
                    <NightAmount
                      engine={store.engine}
                      amountMinor={row.netMinor}
                      currency={currency}
                      signed={true}
                    />
                  </span>
                </div>
              ))}
            </div>
          </PanelSection>

          <PanelSection
            label={t('nights.summary.handsHeading', { count: night.linkedHands.length })}
          >
            {night.linkedHands.length === 0 ? (
              <div className={styles.controlStack}>
                <p className={styles.mutedNote}>{t('nights.summary.handsEmpty')}</p>
                <div className={styles.inlineActionRow}>
                  <Button variant="secondary" onClick={onGoHands}>
                    {t('nights.rail.hands')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className={styles.entryList}>
                {night.linkedHands.map((ref) => {
                  const rec = store.savedHandsByIdSignal.value[ref.handObjectId];
                  return (
                    <div key={ref.handObjectId} className={styles.handCardRow}>
                      <span className={styles.handCardTitle}>
                        <PokerNotation>
                          {rec?.factTitle ?? ref.shorthandSummary ?? ref.handObjectId}
                        </PokerNotation>
                      </span>
                      {rec && (
                        <Button
                          variant="secondary"
                          onClick={() => onOpenHandInReview(ref.handObjectId)}
                        >
                          {t('nights.actions.openInReview')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </PanelSection>

          <PanelSection label={t('nights.receipt.heading')}>
            <div className={styles.receiptStack}>
              <p className={styles.mutedNote}>{t('nights.receipt.subtitle')}</p>
              <div className={styles.captureChipRow}>
                <ChipButton
                  selected={showReceiptNames}
                  onToggle={() => {
                    setShowReceiptNames((prev) => !prev);
                    setReceiptCopied(false);
                  }}
                >
                  {t('nights.receipt.toggleNames')}
                </ChipButton>
                <ChipButton
                  selected={showReceiptAmounts}
                  onToggle={() => {
                    setShowReceiptAmounts((prev) => !prev);
                    setReceiptCopied(false);
                  }}
                >
                  {t('nights.receipt.toggleAmounts')}
                </ChipButton>
                <ChipButton
                  selected={showReceiptHands}
                  onToggle={() => {
                    setShowReceiptHands((prev) => !prev);
                    setReceiptCopied(false);
                  }}
                >
                  {t('nights.receipt.toggleHands')}
                </ChipButton>
              </div>
              <pre className={styles.receiptPre}>
                <PokerNotation>{receiptText}</PokerNotation>
              </pre>
              <div className={styles.inlineActionRow}>
                <Button
                  variant="secondary"
                  disabled={!isSettledOrBalanced}
                  confirmed={receiptCopied}
                  onClick={handleCopyReceipt}
                >
                  {receiptCopied ? t('nights.receipt.copied') : t('nights.receipt.copyBtn')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={!isSettledOrBalanced}
                  onClick={handleDownloadReceipt}
                >
                  {t('nights.receipt.downloadBtn')}
                </Button>
                <Button
                  variant="primary"
                  disabled={!isSettledOrBalanced}
                  onClick={() => {
                    const lines = receiptText.split('\n').filter((l) => l.trim().length > 0);
                    const width = 920;
                    const pad = 48;
                    const lineH = 30;
                    const height = Math.max(360, 170 + lines.length * lineH + 44);
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return;

                    const cs = getComputedStyle(document.documentElement);
                    const tok = (name: string) => cs.getPropertyValue(name).trim() || 'currentColor';
                    const colBg = tok('--bg');
                    const colPanel = tok('--panel');
                    const colAccent = tok('--accent');
                    const colText = tok('--text');
                    const colText2 = tok('--text2');
                    const colOk = tok('--ok');
                    const colLine = tok('--line2');

                    const grad = ctx.createRadialGradient(
                      width * 0.5,
                      height * 0.25,
                      40,
                      width * 0.5,
                      height * 0.5,
                      width * 0.72,
                    );
                    grad.addColorStop(0, colPanel);
                    grad.addColorStop(1, colBg);
                    ctx.fillStyle = grad;
                    ctx.fillRect(0, 0, width, height);

                    ctx.strokeStyle = colAccent;
                    ctx.lineWidth = 3;
                    ctx.strokeRect(18, 18, width - 36, height - 36);

                    ctx.fillStyle = colAccent;
                    ctx.beginPath();
                    ctx.arc(pad + 22, pad + 22, 22, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = colBg;
                    ctx.font = '800 22px system-ui, -apple-system, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText('R', pad + 22, pad + 23);

                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'alphabetic';
                    ctx.fillStyle = colAccent;
                    ctx.font = '700 13px system-ui, -apple-system, sans-serif';
                    ctx.fillText('RIVERLINE · MORNING-AFTER RECEIPT', pad + 58, pad + 18);
                    ctx.fillStyle = colText;
                    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
                    ctx.fillText(`${night.session.title} · ${dateStamp}`, pad + 58, pad + 44);

                    ctx.strokeStyle = colLine;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(pad, pad + 64);
                    ctx.lineTo(width - pad, pad + 64);
                    ctx.stroke();

                    ctx.font = '500 18px ui-monospace, SFMono-Regular, Consolas, monospace';
                    lines.slice(1).forEach((line, idx) => {
                      const y = pad + 102 + idx * lineH;
                      ctx.fillStyle = line.includes('+')
                        ? colOk
                        : line.includes('->') || line.includes('→')
                          ? colAccent
                          : colText;
                      ctx.fillText(line.slice(0, 82), pad, y);
                    });

                    ctx.fillStyle = colText2;
                    ctx.font = '500 12px system-ui, -apple-system, sans-serif';
                    ctx.fillText('Zero-rake balanced ledger · Riverline Desktop', pad, height - 32);

                    canvas.toBlob((blob) => {
                      if (!blob) return;
                      const tryCopy =
                        typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
                          ? navigator.clipboard
                              .write([new ClipboardItem({ 'image/png': blob })])
                              .then(() => true)
                              .catch(() => false)
                          : Promise.resolve(false);
                      void tryCopy.then((copied) => {
                        if (copied) {
                          setReceiptPngStatus(loc('Image copied', 'Картинка скопирована', 'התמונה הועתקה'));
                        } else {
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `riverline-night-${dateStamp}.png`;
                          a.click();
                          URL.revokeObjectURL(url);
                          setReceiptPngStatus(loc('Image saved', 'Картинка сохранена', 'התמונה נשמרה'));
                        }
                        window.setTimeout(() => setReceiptPngStatus(null), 2600);
                      });
                    }, 'image/png');
                  }}
                >
                  {receiptPngStatus ?? loc('Copy PNG', 'Скопировать PNG', 'העתק PNG')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    const pack = store.exportActiveNightPack();
                    if (!pack) return;
                    const blob = new Blob([pack.json], { type: 'application/json;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = pack.filename;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  {loc('Export JSON', 'Экспорт JSON', 'ייצא JSON')}
                </Button>
              </div>
            </div>
          </PanelSection>
        </Panel>
      </div>
    </div>
  );
}
