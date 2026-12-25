import { toRecordedSeatCount } from '../../../domain/storage/types';
import { useState } from 'preact/hooks';
import { getSharedHandRecorderStore } from '../../../domain/hand';
import type { ReviewStore } from '../../../domain/review';
import { tokenizeActionShorthandLine } from '../../../domain/shorthand';
import { loc, t } from '../../../i18n';
import { exportSpotSnapshotPng } from '../../kit/snapshot-card/exportSpotPng';
import { Button } from '../../kit/button/Button';
import { ChipButton } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { PanelSection } from '../../kit/panel/Panel';
import styles from './ReviewRoom.module.css';
import { formatAmount, formatStreetName } from './reviewFormatters';

export interface WhatIfShareTabProps {
  readonly active: boolean;
  readonly store: ReviewStore;
  readonly record: NonNullable<ReviewStore['activeRecordSignal']['value']>;
  readonly snap: NonNullable<ReviewStore['replaySnapshotSignal']['value']>;
  readonly pokerState: NonNullable<ReviewStore['currentPokerStateSignal']['value']>;
  readonly currentDecision: ReviewStore['currentDecisionSignal']['value'];
  readonly evalData: ReviewStore['decisionEvaluationSignal']['value'];
  readonly unit: 'bb' | '₪';
}

/** What the price would be at other sizes, similar hands, and the share card. Stays mounted so its toggles keep. */
export function WhatIfShareTab({ active, store, record, snap, pokerState, currentDecision, evalData, unit }: WhatIfShareTabProps) {
  const [whatIfFraction, setWhatIfFraction] = useState<0.5 | 0.67 | 1>(0.67);
  const [sharePositions, setSharePositions] = useState(true);
  const [shareAmounts, setShareAmounts] = useState(true);
  const [shareNotes, setShareNotes] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [handCodeMsg, setHandCodeMsg] = useState<string | null>(null);
  const [importHandOpen, setImportHandOpen] = useState(false);
  const [importHandDraft, setImportHandDraft] = useState('');

  if (!active) return null;
  return (
        <div className={styles.inspectorBody}>
          {currentDecision && (() => {
            const potBb = currentDecision.potBeforeDecisionMilliBb / 1000;
            const toCallBb = currentDecision.facingBet
              ? currentDecision.callEconomics.callCommitmentMilliBb / 1000
              : 0;
            const heroPlayerAtState = pokerState.players.find(
              (p) => p.playerId === record.payload.heroPlayerId,
            );
            const heroStackBb =
              ((heroPlayerAtState?.currentStackMilliBb ?? 0) +
                (currentDecision.actionMeta.amountMilliBb ?? 0)) /
              1000;
            const potAfterCall = potBb + toCallBb;
            const callReqPct =
              potAfterCall > 0 ? ((toCallBb / potAfterCall) * 100).toFixed(1) : '0.0';
            const callNextSpr =
              potAfterCall > 0
                ? (Math.max(0, heroStackBb - toCallBb) / potAfterCall).toFixed(1)
                : '0.0';

            const raiseExtraBb = Math.max(1, Number((potAfterCall * whatIfFraction).toFixed(1)));
            const totalInvestedBb = toCallBb + raiseExtraBb;
            const breakEvenFoldPct =
              potBb + totalInvestedBb > 0
                ? ((totalInvestedBb / (potBb + totalInvestedBb)) * 100).toFixed(1)
                : '0.0';
            const finalCalledPotBb = potBb + toCallBb + raiseExtraBb * 2;
            const villainPricePct =
              finalCalledPotBb > 0
                ? ((raiseExtraBb / finalCalledPotBb) * 100).toFixed(1)
                : '0.0';
            const raiseNextSpr =
              finalCalledPotBb > 0
                ? (Math.max(0, heroStackBb - totalInvestedBb) / finalCalledPotBb).toFixed(1)
                : '0.0';

            const decisionPosition =
              currentDecision.actionMeta.positionLabel ?? record.payload.heroPositionLabel;
            const minBoardLen = currentDecision.boardAtDecision.length;
            const echoHands = store.savedHandsSignal.value.filter(
              (h) =>
                h.objectId !== record.objectId &&
                !h.archived &&
                h.payload.heroPositionLabel === decisionPosition &&
                h.payload.pokerState.board.length >= minBoardLen,
            );

            return (
              <>
                <PanelSection label={t('review.whatIf.heading')}>
                  <div className={styles.thinkingStack}>
                    <p className={styles.honestyNote}>
                      {t('review.whatIf.ifFold', {
                        pot: formatAmount(potBb, unit),
                        unit,
                      })}
                    </p>
                    {toCallBb > 0 && (
                      <p className={styles.honestyNote}>
                        {t('review.whatIf.ifCall', {
                          call: formatAmount(toCallBb, unit),
                          pot: formatAmount(potAfterCall, unit),
                          req: callReqPct,
                          spr: callNextSpr,
                        })}
                      </p>
                    )}
                    <div className={styles.chipGroup}>
                      <ChipButton
                        selected={whatIfFraction === 0.5}
                        onToggle={() => setWhatIfFraction(0.5)}
                      >
                        {t('review.whatIf.sizeHalf')}
                      </ChipButton>
                      <ChipButton
                        selected={whatIfFraction === 0.67}
                        onToggle={() => setWhatIfFraction(0.67)}
                      >
                        {t('review.whatIf.sizeTwoThirds')}
                      </ChipButton>
                      <ChipButton
                        selected={whatIfFraction === 1}
                        onToggle={() => setWhatIfFraction(1)}
                      >
                        {t('review.whatIf.sizePot')}
                      </ChipButton>
                    </div>
                    <p className={styles.honestyNote}>
                      {t('review.whatIf.ifVillainFolds', {
                        bet: formatAmount(totalInvestedBb, unit),
                        pot: formatAmount(potBb, unit),
                        be: breakEvenFoldPct,
                      })}
                    </p>
                    <p className={styles.honestyNote}>
                      {t('review.whatIf.ifVillainCalls', {
                        bet: formatAmount(totalInvestedBb, unit),
                        pot: formatAmount(finalCalledPotBb, unit),
                        vPrice: villainPricePct,
                        spr: raiseNextSpr,
                      })}
                    </p>
                  </div>
                </PanelSection>

                <PanelSection label={t('review.echo.heading')}>
                  <div className={styles.thinkingStack}>
                    <p className={styles.honestyNote}>
                      {t('review.echo.summary', {
                        count: echoHands.length,
                        street: formatStreetName(currentDecision.street),
                        position: decisionPosition,
                      })}
                    </p>
                    {echoHands.length === 0 ? (
                      <p className={styles.honestyNote}>{t('review.echo.empty')}</p>
                    ) : (
                      <div className={styles.chipGroup}>
                        {echoHands.slice(0, 3).map((echo) => (
                          <ChipButton
                            key={echo.objectId}
                            selected={false}
                            onToggle={() => store.openSavedHand(echo)}
                          >
                            {echo.factTitle}
                          </ChipButton>
                        ))}
                      </div>
                    )}
                  </div>
                </PanelSection>
              </>
            );
          })()}

          {(() => {
            const boardText =
              record.payload.pokerState.board.length > 0
                ? record.payload.pokerState.board.join(' ')
                : t('recorder.street.preflop');
            const lastPotSummary = [...snap.streetSummaries]
              .reverse()
              .find((s) => s.available && s.potMilliBb > 0);
            const potPart =
              shareAmounts && lastPotSummary
                ? ` · ${formatAmount(lastPotSummary.potMilliBb / 1000, unit)}`
                : '';
            const sanitizeLine = (line: string) =>
              line
                .split(/\s+/)
                .filter(Boolean)
                .map((tok) => {
                  let next = tok;
                  if (!sharePositions) {
                    next = next.replace(/^(?:utg\+1|utg|lj|hj|co|btn|sb|bb):/i, '');
                  }
                  if (!shareAmounts) {
                    next = next.replace(/^([br])\d+(?:\.\d+)?$/i, '$1');
                  }
                  return next;
                })
                .filter(Boolean)
                .join(' ');
            const shareLines: string[] = [
              `Riverline · ${sharePositions ? record.payload.heroPositionLabel : t('recorder.table.heroLabel')} (${record.payload.heroCards.join(' ')})`,
              `${boardText}${potPart}`,
              ...(sharePositions || shareAmounts
                ? [sanitizeLine(record.payload.shorthandLine)]
                : []),
            ];
            if (currentDecision && evalData.heroEquityPct !== null) {
              shareLines.push(
                `${formatStreetName(currentDecision.street)}: ${evalData.heroEquityPct.toFixed(1)}%`,
              );
            }
            const trimmedHandNote = (record.payload.handNote ?? '').trim();
            if (shareNotes && trimmedHandNote) {
              shareLines.push(trimmedHandNote);
            }
            const shareCardText = shareLines.join('\n');

            return (
              <PanelSection label={t('review.share.heading')}>
                <div className={styles.thinkingStack}>
                  <div className={styles.chipGroup}>
                    <ChipButton
                      selected={sharePositions}
                      onToggle={() => setSharePositions((v) => !v)}
                    >
                      {t('review.share.showPositions')}
                    </ChipButton>
                    <ChipButton
                      selected={shareAmounts}
                      onToggle={() => setShareAmounts((v) => !v)}
                    >
                      {t('review.share.showAmounts')}
                    </ChipButton>
                    <ChipButton
                      selected={shareNotes}
                      onToggle={() => setShareNotes((v) => !v)}
                    >
                      {t('review.share.showNotes')}
                    </ChipButton>
                  </div>
                  <pre className={styles.honestyNote}>{shareCardText}</pre>
                  <div className={styles.decisionActions}>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard?.writeText?.(shareCardText)?.catch(() => {});
                        setShareCopied(true);
                      }}
                    >
                      {shareCopied ? t('review.share.copied') : t('review.share.copy')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        try {
                          const compact = {
                            line: record.payload.shorthandLine,
                            hc: record.payload.heroCards,
                            pos: record.payload.heroPositionLabel,
                            st: record.payload.startingStackBb,
                            seats: record.payload.seatCount,
                            n: record.payload.handNote ?? '',
                          };
                          const code = `RLH1:${btoa(unescape(encodeURIComponent(JSON.stringify(compact))))}`;
                          void navigator.clipboard?.writeText?.(code)?.catch(() => {});
                          setHandCodeMsg(
                            loc('Hand code copied', 'Код раздачи скопирован', 'קוד היד הועתק'),
                          );
                          window.setTimeout(() => setHandCodeMsg(null), 2600);
                        } catch {
                          setHandCodeMsg(
                            loc(
                              'Could not copy code',
                              'Не удалось скопировать код',
                              'לא ניתן להעתיק קוד',
                            ),
                          );
                        }
                      }}
                    >
                      {handCodeMsg ??
                        loc('Copy hand code', 'Копировать код', 'העתק קוד יד')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setImportHandOpen((prev) => !prev);
                        setImportHandDraft('');
                      }}
                    >
                      {importHandOpen
                        ? loc('Cancel', 'Отмена', 'ביטול')
                        : loc('Import code', 'Импорт кода', 'ייבא קוד')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const blob = new Blob([shareCardText], {
                          type: 'text/plain;charset=utf-8',
                        });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = 'riverline-hand.txt';
                        document.body.appendChild(link);
                        link.click();
                        link.remove();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      {t('review.share.download')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const ps = record.payload.pokerState;
                        void exportSpotSnapshotPng({
                          title: loc('Hand Review Snapshot', 'Снимок разбора раздачи', 'צילום סקירת יד'),
                          subtitle: sharePositions
                            ? `${ps.board.length > 0 ? ps.board.join(' ') : loc('Preflop', 'Префлоп', 'פרה-פלופ')} · ${loc('Pot', 'Банк', 'קופה')} ${(ps.potMilliBb / 1000).toFixed(1)} bb`
                            : `${loc('Pot', 'Банк', 'קופה')} ${(ps.potMilliBb / 1000).toFixed(1)} bb`,
                          tierLabel:
                            evalData.tier === 'exact'
                              ? loc('Exact', 'Точно', 'מדויק')
                              : evalData.tier === 'estimated'
                                ? loc('Estimated', 'Оценка', 'משוער')
                                : loc('Verified', 'Проверено', 'מאומת'),
                          board: ps.board,
                          heroHand:
                            record.payload.heroCards.length === 2
                              ? record.payload.heroCards.join(' ')
                              : undefined,
                          potLabel: `${loc('Pot', 'Банк', 'קופה')} ${(ps.potMilliBb / 1000).toFixed(1)} bb`,
                          caption:
                            evalData.heroEquityPct !== null
                              ? loc(`Equity ${evalData.heroEquityPct.toFixed(1)}%${evalData.requiredEquityPct !== null ? `, needed ${evalData.requiredEquityPct.toFixed(1)}%` : ''}.`, `Эквити ${evalData.heroEquityPct.toFixed(1)}%${evalData.requiredEquityPct !== null ? `, нужно ${evalData.requiredEquityPct.toFixed(1)}%` : ''}.`, `אקוויטי ${evalData.heroEquityPct.toFixed(1)}%${evalData.requiredEquityPct !== null ? `, נדרש ${evalData.requiredEquityPct.toFixed(1)}%` : ''}.`)
                              : loc('Saved hand review snapshot', 'Снимок разбора раздачи', 'צילום סקירת יד'),
                          hideAmounts: !shareAmounts,
                          fileName: `riverline-hand-${record.objectId.slice(0, 8)}.png`,
                        });
                      }}
                    >
                      {loc('Export PNG', 'Скачать PNG', 'ייצא PNG')}
                    </Button>
                  </div>
                  {importHandOpen && (
                    <div className={styles.decisionActions}>
                      <TextField
                        ariaLabel={loc(
                          'Paste RLH1 hand code',
                          'Вставьте код раздачи RLH1',
                          'הדבק קוד יד RLH1',
                        )}
                        value={importHandDraft}
                        placeholder={loc(
                          'Paste RLH1:... hand code from a friend',
                          'Вставьте код RLH1:... от друга',
                          'הדבק קוד RLH1:... מחבר',
                        )}
                        ltrInput
                        onValueChange={setImportHandDraft}
                      />
                      <Button
                        variant="primary"
                        onClick={() => {
                          const raw = importHandDraft.trim();
                          if (!raw.startsWith('RLH1:')) {
                            setHandCodeMsg(
                              loc('Invalid hand code', 'Неверный код раздачи', 'קוד יד לא תקין'),
                            );
                            return;
                          }
                          try {
                            const parsed = JSON.parse(
                              decodeURIComponent(escape(atob(raw.slice(5)))),
                            ) as {
                              line?: string;
                              hc?: [string, string];
                              pos?: string;
                              st?: number;
                              seats?: number;
                              n?: string;
                            };
                            if (parsed.line) {
                              const handStore = getSharedHandRecorderStore();
                              handStore.resetHand();
                              const read = handStore.importParsedHand({
                                tokens: tokenizeActionShorthandLine(parsed.line),
                                ...(parsed.seats ? { seatCount: toRecordedSeatCount(parsed.seats) } : {}),
                                ...(typeof parsed.st === 'number' && parsed.st > 0 ? { startingStackBb: parsed.st } : {}),
                                ...(typeof parsed.pos === 'string' ? { heroPositionLabel: parsed.pos } : {}),
                                ...(parsed.hc?.length === 2 ? { heroCards: parsed.hc } : {}),
                              });
                              if (!read) {
                                setHandCodeMsg(
                                  loc('Invalid hand code', 'Неверный код раздачи', 'קוד יד לא תקין'),
                                );
                                return;
                              }
                              if (parsed.n) {
                                handStore.setHandNote(parsed.n);
                              }
                              void handStore.saveCurrentHand().then((saved) => {
                                if (saved) {
                                  void store.openSavedHand(saved);
                                }
                              });
                              setImportHandOpen(false);
                              setImportHandDraft('');
                              setHandCodeMsg(
                                loc('Hand imported', 'Раздача импортирована', 'היד יובאה'),
                              );
                              window.setTimeout(() => setHandCodeMsg(null), 2600);
                            }
                          } catch {
                            setHandCodeMsg(
                              loc('Invalid hand code', 'Неверный код раздачи', 'קוד יד לא תקין'),
                            );
                          }
                        }}
                      >
                        {loc('Import', 'Импорт', 'ייבוא')}
                      </Button>
                    </div>
                  )}
                </div>
              </PanelSection>
            );
          })()}
        </div>
  );
}
