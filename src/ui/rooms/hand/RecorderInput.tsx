import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  parseHandHistoryText,
  splitMultiHandHistory,
  type TicketChoiceId,
} from '../../../domain/hand';
import { validateActionShorthandToken } from '../../../domain/shorthand';
import { formatNumber, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { HeatGrid } from '../../kit/heat-grid/HeatGrid';
import { TextField } from '../../kit/input/TextField';
import { TokenInput } from '../../kit/input/TokenInput';
import {
  OptionTickets,
} from '../../kit/option-tickets/OptionTickets';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';
import { formatAmountWithUnit } from './handRoomFormat';

/** Entering the next action: taps, typed shorthand, board cards, showdown. */
export function RecorderInput({ model }: { model: HandRoomModel }) {
  const { unit, state, inputMode, selectedTicket, selectedSizeId, approximateSize, pendingBoardCards, canFoldRemaining, shorthandTokens, shorthandDraft, modeOptions, tickets, showLadder, kitSizes, boardHeatRows, currentActor, neededBoardCount, chancePrompt, tierConfig, semanticShorthandError, winnerLabels, handleQuickShorthandSubmit, setPickerTarget, setRevealStagedFirst, quickShorthand, setQuickShorthand, pasteOpen, setPasteOpen, pasteText, setPasteText, pasteError, setPasteError, batchStatus, setBatchStatus, keypadOpen, setKeypadOpen, store } = model;
  return (
    <>
              <Panel
                title={
                  currentActor
                    ? currentActor.playerId === 'hero'
                      ? t('recorder.turn.prompt', {
                          actor: t('recorder.table.heroLabel'),
                          position: currentActor.position,
                        })
                      : t('recorder.turn.promptPositionOnly', {
                          position: currentActor.position,
                        })
                    : state.phase === 'chance'
                      ? chancePrompt
                      : state.phase === 'showdown'
                        ? t('recorder.showdown.heading')
                        : t('recorder.terminal.heading')
                }
                tier={tierConfig}
              >
                {inputMode === 'tap' && (
                  <>
                    {state.phase === 'betting' ? (
                      <>
                <OptionTickets
                  tickets={tickets}
                  selectedTicketId={selectedTicket}
                  onSelectTicket={(id) => {
                    const choice = id as TicketChoiceId;
                    store.selectTicket(choice);
                    if (
                      store.quickTapVillainsSignal.value &&
                      currentActor &&
                      currentActor.playerId !== 'hero' &&
                      (choice === 'fold' || choice === 'check' || choice === 'call')
                    ) {
                      playTableSound('confirm');
                      store.confirmTicketAction();
                    }
                  }}
                  ladderLabel={showLadder ? t('recorder.tickets.ladderLabel') : undefined}
                  sizes={kitSizes}
                  selectedSizeId={selectedSizeId}
                  onSelectSize={(id) => store.selectSizeId(id as 's1' | 's2' | 's3')}
                  onAdjustSize={(id, nextVal) =>
                    store.adjustLadderSize(id as 's1' | 's2' | 's3', nextVal)
                  }
                  onResetSizes={() => store.resetSizeLadder()}
                  confirmLabel={t('recorder.actions.confirmAction')}
                  onConfirm={() => store.confirmTicketAction()}
                  confirmDisabled={!selectedTicket}
                />

                {showLadder && (
                  <div className={styles.quickRow}>
                    <ChipButton
                      selected={approximateSize}
                      onToggle={(next) => store.setApproximateSize(next)}
                    >
                      {t('recorder.actions.approximate')}
                    </ChipButton>
                    {state.potMilliBb > 0 &&
                      kitSizes &&
                      kitSizes.length > 0 &&
                      ([0.33, 0.5, 0.75, 1] as const).map((pct) => {
                        const targetSize =
                          kitSizes.find((s) => s.id === selectedSizeId) ?? kitSizes[0]!;
                        const rawBb = Math.round(((state.potMilliBb * pct) / 1000) * 10) / 10;
                        const minBb = targetSize.min ?? 0.5;
                        const maxBb = targetSize.max ?? rawBb;
                        const clampedBb = Math.max(minBb, Math.min(maxBb, rawBb));
                        return (
                          <Button
                            key={pct}
                            variant="secondary"
                            onClick={() =>
                              store.adjustLadderSize(
                                targetSize.id as 's1' | 's2' | 's3',
                                clampedBb,
                              )
                            }
                          >
                            {pct === 1
                              ? t('recorder.tickets.potFull')
                              : `${Math.round(pct * 100)}%`}
                          </Button>
                        );
                      })}
                  </div>
                )}
              </>
            ) : state.phase === 'chance' ? (
              <div className={styles.boardPickerBox}>
                <div className={styles.stagedSlots}>
                  <div className={styles.stagedCards}>
                    {Array.from({ length: neededBoardCount }, (_, i) => {
                      const picked = pendingBoardCards[i];
                      return picked ? (
                        <PlayingCard key={picked} card={picked} size="small" />
                      ) : (
                        <span key={i} className={styles.stagedSlotEmpty}>
                          {t('recorder.board.slotEmpty')}
                        </span>
                      );
                    })}
                  </div>
                  <div className={styles.stagedActions}>
                    <Button
                      variant="primary"
                      disabled={pendingBoardCards.length !== neededBoardCount}
                      onClick={() => store.commitPendingBoardCards()}
                    >
                      {t('recorder.board.confirmStreet', {
                        picked: pendingBoardCards.length,
                        needed: neededBoardCount,
                      })}
                    </Button>
                    <Button variant="secondary" onClick={() => store.dealRandomPendingStreet()}>
                      {t('recorder.board.randomStreet')}
                    </Button>
                  </div>
                </div>

                <HeatGrid
                  variant="runout"
                  ariaLabel={t('recorder.board.gridAria')}
                  rows={boardHeatRows}
                  activeId={pendingBoardCards[pendingBoardCards.length - 1] ?? null}
                  onActivateCell={(cell) => store.togglePendingBoardCard(cell.id)}
                />
              </div>
            ) : state.phase === 'showdown' ? (
              <div className={styles.terminalBox}>
                <p className={styles.terminalLine}>{t('recorder.showdown.revealPrompt')}</p>
                <div className={styles.revealRow}>
                  {(state.showdown.requiredRevealPlayerIds ?? []).map((pid) => {
                    const p = state.players.find((pl) => pl.playerId === pid);
                    if (!p) return null;
                    return (
                      <Button
                        key={pid}
                        variant="secondary"
                        onClick={() => {
                          setRevealStagedFirst(null);
                          setPickerTarget({
                            kind: 'reveal',
                            playerId: pid,
                            title: t('recorder.showdown.pickCardTitle', { slot: 1 }),
                          });
                        }}
                      >
                        {t('recorder.showdown.revealBtn', { position: p.position })}
                      </Button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={styles.terminalBox}>
                <p className={styles.terminalLine}>
                  {state.terminal.reason === 'showdown'
                    ? t('recorder.terminal.wonShowdown', { winners: winnerLabels })
                    : t('recorder.terminal.wonFold', { winners: winnerLabels })}
                </p>
                {Object.entries(state.terminal.payoutsMilliBbByPlayer).map(([pid, amt]) => {
                  const pos = state.players.find((p) => p.playerId === pid)?.position ?? pid;
                  return (
                    <p key={pid} className={styles.terminalLine}>
                      {tNodes('recorder.terminal.payoutLine', {
                        position: <PokerNotation>{pos}</PokerNotation>,
                        amount: <PokerNotation>{formatAmountWithUnit(amt, unit)}</PokerNotation>,
                      })}
                    </p>
                  );
                })}
              </div>
                    )}

                    <div className={styles.modeBar}>
                      <div className={styles.headerButtons}>
                        <ChipButton
                          selected={store.quickTapVillainsSignal.value}
                          onToggle={(next) => store.setQuickTapVillains(next)}
                        >
                          {t('recorder.actions.quickTapVillains')}
                        </ChipButton>
                        {canFoldRemaining && (
                          <Button variant="secondary" onClick={() => store.foldRemainingToHeroOrEnd()}>
                            {t('recorder.actions.foldRemaining')}
                          </Button>
                        )}
                      </div>
                      <Button
                        variant="secondary"
                        disabled={store.stepsSignal.value.length === 0}
                        onClick={() => store.stepBack()}
                      >
                        {t('recorder.actions.undo')}
                      </Button>
                    </div>
                  </>
                )}

                <div className={styles.fastShorthandDock}>
                  <div className={styles.fastShorthandHeader}>
                    <SegmentedControl
                      ariaLabel={t('recorder.mode.label')}
                      options={modeOptions}
                      value={inputMode}
                      onChange={(next) => store.setInputMode(next)}
                    />
                  </div>

                  {inputMode === 'tap' && (
                    <div className={styles.quickShorthandForm}>
                      <input
                        type="text"
                        dir="ltr"
                        className={styles.quickShorthandInput}
                        value={quickShorthand}
                        onInput={(e) => {
                          setQuickShorthand(e.currentTarget.value);
                          store.setShorthandDraft('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleQuickShorthandSubmit();
                          }
                        }}
                        placeholder={loc(
                          'Tell the hand: I have AsKd, co raises 2.5, I call',
                          'Опишите раздачу: у меня AsKd, co рейз 2.5, я колл',
                          'ספר את היד: יש לי AsKd, co מעלה 2.5, אני משווה',
                        )}
                        aria-label={loc(
                          'Fast shorthand quick entry',
                          'Быстрый ввод шортхенда',
                          'הזנה מהירה בקיצור',
                        )}
                      />
                      <Button
                        variant="secondary"
                        disabled={!quickShorthand.trim()}
                        onClick={handleQuickShorthandSubmit}
                      >
                        {loc('Apply', 'Применить', 'החל')}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          store.setInputMode('shorthand');
                          setPasteOpen(true);
                          setPasteError(null);
                          setBatchStatus(null);
                        }}
                      >
                        {loc('Paste', 'Вставить', 'הדבק')}
                      </Button>
                    </div>
                  )}

                  {inputMode === 'tap' && quickShorthand && store.shorthandErrorSignal.value && (
                    <p className={styles.errorText} role="alert">
                      <PokerNotation>
                        {semanticShorthandError ?? `“${store.shorthandErrorSignal.value}”: ${t('recorder.shorthand.errToken')}`}
                      </PokerNotation>
                    </p>
                  )}

                  {inputMode === 'shorthand' && (
                    <div className={styles.shorthandBox} data-tour="recorder-shorthand">
                      <TokenInput
                        tokens={[...shorthandTokens]}
                        onTokensChange={(next) => store.setShorthandTokens(next)}
                        draft={shorthandDraft}
                        onDraftChange={(next) => store.setShorthandDraft(next)}
                        onSubmitLine={() => store.applyShorthandLine()}
                        validateToken={(tok) => {
                          const res = validateActionShorthandToken(tok);
                          return res.valid
                            ? { valid: true }
                            : {
                                valid: false,
                                reason: res.reasonKey ? t(res.reasonKey) : t('recorder.shorthand.errToken'),
                              };
                        }}
                        placeholder={t('recorder.shorthand.placeholder')}
                        ariaLabel={t('recorder.shorthand.label')}
                      />

                      {semanticShorthandError && (
                        <p className={styles.errorText} role="alert">
                          {semanticShorthandError}
                        </p>
                      )}

                      {(() => {
                        const steps = store.stepsSignal.value;
                        const heroCards = store.heroCardsSignal.value;
                        const heroSeatIdx = store.heroSeatIndexSignal.value;
                        const heroPlayer = state.players[heroSeatIdx];
                        const heroId = heroPlayer?.playerId;
                        const heroPos = heroPlayer?.position ?? 'Hero';
                        const foldedPremiumPreflop = (() => {
                          if (!heroId || !heroCards || heroCards.length !== 2) return false;
                          let foldedPre = false;
                          for (const st of steps) {
                            if (st.kind === 'chance') break;
                            if (st.kind === 'action' && st.playerId === heroId && st.type === 'fold') {
                              foldedPre = true;
                              break;
                            }
                          }
                          if (!foldedPre) return false;
                          const ranks = '23456789TJQKA';
                          const r0 = ranks.indexOf(heroCards[0]![0]!.toUpperCase());
                          const r1 = ranks.indexOf(heroCards[1]![0]!.toUpperCase());
                          const hi = Math.max(r0, r1);
                          const lo = Math.min(r0, r1);
                          const suited = heroCards[0]![1]?.toLowerCase() === heroCards[1]![1]?.toLowerCase();
                          // Premium hands: TT+, AK, AQ, AJs, KQs
                          return (
                            (hi === lo && hi >= 8) ||
                            (hi === 12 && lo >= 10) ||
                            (hi === 12 && lo === 9 && suited) ||
                            (hi === 11 && lo === 10 && suited)
                          );
                        })();
                        const readbackParts = steps
                          .filter((st) => st.kind === 'action')
                          .slice(0, 12)
                          .map((st) => {
                            const pl = state.players.find((p) => p.playerId === st.playerId);
                            const who =
                              st.playerId === heroId
                                ? `${loc('Hero', 'Hero', 'גיבור')} (${pl?.position ?? heroPos})`
                                : (pl?.position ?? st.playerId);
                            const act =
                              st.type === 'fold'
                                ? loc('folds', 'фолд', 'מקפל')
                                : st.type === 'check'
                                  ? loc('checks', 'чек', 'צ׳ק')
                                  : st.type === 'call'
                                    ? loc('calls', 'колл', 'משווה')
                                    : st.type === 'bet'
                                      ? loc('bets', 'бет', 'מהמר')
                                      : st.type === 'raise'
                                        ? loc('raises', 'рейз', 'מעלה')
                                        : loc('all-in', 'олл-ин', 'אול-אין');
                            const amt =
                              st.amountToMilliBb !== null && st.amountToMilliBb > 0
                                ? ` ${formatNumber(st.amountToMilliBb / 1000, { maximumFractionDigits: 1 })} bb`
                                : '';
                            return `${who} ${act}${amt}`;
                          });
                        return (
                          <>
                            {foldedPremiumPreflop && heroCards && (
                              <p className={styles.errorText} role="alert">
                                {loc(
                                  `Check seat order: you folded ${heroCards.join(' ')} preflop as ${heroPos}. Is that right?`,
                                  `Проверьте порядок мест: вы сфолдили ${heroCards.join(' ')} на префлопе с ${heroPos}. Это верно?`,
                                  `בדוק סדר מושבים: קיפלת ${heroCards.join(' ')} בפרפלופ מעמדת ${heroPos}. האם זה נכון?`,
                                )}
                              </p>
                            )}
                            {readbackParts.length > 0 && (
                              <p className={styles.helperText}>
                                {`${loc('Parsed line', 'Распознанная линия', 'שורה שנקלטה')}: ${readbackParts.join(' · ')}`}
                              </p>
                            )}
                          </>
                        );
                      })()}

                      <div className={styles.shorthandFooter}>
                        <p className={styles.helperText}>
                          <PokerNotation>{t('recorder.shorthand.helper')}</PokerNotation>
                        </p>
                        <div className={styles.toolbarActions}>
                          <ChipButton
                            selected={keypadOpen}
                            onToggle={() => setKeypadOpen((open) => !open)}
                    >
                      {t('recorder.keypad.toggle')}
                    </ChipButton>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setPasteOpen((open) => !open);
                        setPasteError(null);
                        setBatchStatus(null);
                      }}
                    >
                      {t('recorder.import.toggle')}
                    </Button>
                    <Button variant="primary" onClick={() => store.applyShorthandLine()}>
                      {t('recorder.shorthand.apply')}
                    </Button>
                  </div>
                </div>

                {keypadOpen && (
                  <div className={styles.toolbarActions} role="group" aria-label={t('recorder.keypad.toggle')}>
                    {(['F', 'X', 'C', 'R 2.5', 'B 50%', 'B 67%', 'AI'] as const).map((macro) => (
                      <Button
                        key={macro}
                        variant="secondary"
                        onClick={() => {
                          const parts = macro.split(' ');
                          store.setShorthandTokens([...shorthandTokens, ...parts]);
                        }}
                      >
                        <PokerNotation>{macro}</PokerNotation>
                      </Button>
                    ))}
                    <Button
                      variant="secondary"
                      disabled={shorthandTokens.length === 0}
                      onClick={() => store.setShorthandTokens(shorthandTokens.slice(0, -1))}
                    >
                      {'⌫'}
                    </Button>
                  </div>
                )}

                {pasteOpen && (
                  <div className={styles.shorthandBox}>
                    <TextField
                      multiline
                      rows={4}
                      value={pasteText}
                      onValueChange={(next) => {
                        setPasteText(next);
                        setPasteError(null);
                      }}
                      placeholder={t('recorder.import.placeholder')}
                      ariaLabel={t('recorder.import.aria')}
                      ltrInput={true}
                    />
                    {pasteError && (
                      <p className={styles.errorText} role="alert">
                        {pasteError}
                      </p>
                    )}
                    {batchStatus && (
                      <p className={styles.helperText} role="status">
                        {batchStatus}
                      </p>
                    )}
                    <div className={styles.toolbarActions}>
                      {(() => {
                        const batchChunks = splitMultiHandHistory(pasteText);
                        return batchChunks.length >= 2 ? (
                          <Button
                            variant="primary"
                            onClick={() => {
                              void (async () => {
                                let imported = 0;
                                for (const chunk of batchChunks) {
                                  const parsed = parseHandHistoryText(chunk);
                                  if (!parsed.ok) continue;
                                  if (parsed.seatCount !== undefined) {
                                    store.setSeatCount(parsed.seatCount);
                                  }
                                  const latestState = store.handSnapshotSignal.value.pokerState;
                                  if (parsed.heroPositionLabel) {
                                    const targetPos = parsed.heroPositionLabel.toUpperCase();
                                    const matchSeat = latestState.players.find(
                                      (p) => p.position.toUpperCase() === targetPos,
                                    );
                                    if (matchSeat) store.setHeroSeatIndex(matchSeat.seat);
                                  }
                                  if (parsed.heroCards) {
                                    store.setHeroCard(0, parsed.heroCards[0]);
                                    store.setHeroCard(1, parsed.heroCards[1]);
                                  }
                                  store.setShorthandTokens([...parsed.tokens]);
                                  store.setShorthandDraft('');
                                  if (store.applyShorthandLine()) {
                                    await store.saveCurrentHand();
                                    imported += 1;
                                  }
                                }
                                setBatchStatus(
                                  t('recorder.import.batchDone', {
                                    imported,
                                    total: batchChunks.length,
                                  }),
                                );
                              })();
                            }}
                          >
                            {t('recorder.import.batchBtn', { count: batchChunks.length })}
                          </Button>
                        ) : null;
                      })()}
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const parsed = parseHandHistoryText(pasteText);
                          if (!parsed.ok) {
                            setPasteError(parsed.message);
                            return;
                          }
                          if (parsed.seatCount !== undefined) {
                            store.setSeatCount(parsed.seatCount);
                          }
                          const latestState = store.handSnapshotSignal.value.pokerState;
                          if (parsed.heroPositionLabel) {
                            const targetPos = parsed.heroPositionLabel.toUpperCase();
                            const matchSeat = latestState.players.find(
                              (p) => p.position.toUpperCase() === targetPos,
                            );
                            if (matchSeat) {
                              store.setHeroSeatIndex(matchSeat.seat);
                            }
                          }
                          if (parsed.heroCards) {
                            store.setHeroCard(0, parsed.heroCards[0]);
                            store.setHeroCard(1, parsed.heroCards[1]);
                          }
                          store.setShorthandTokens([...parsed.tokens]);
                          store.setShorthandDraft('');
                          if (store.applyShorthandLine()) {
                            if (parsed.revealedCardsByPosition) {
                              const postState = store.handSnapshotSignal.value.pokerState;
                              for (const [pos, cards] of Object.entries(parsed.revealedCardsByPosition)) {
                                const seatPlayer = postState.players.find(
                                  (p) =>
                                    p.position.toUpperCase() === pos.toUpperCase() &&
                                    p.seat !== store.heroSeatIndexSignal.value,
                                );
                                if (seatPlayer) {
                                  store.revealOpponentHoleCards(seatPlayer.playerId, cards);
                                }
                              }
                            }
                            setPasteOpen(false);
                            setPasteError(null);
                          }
                        }}
                      >
                        {t('recorder.import.apply')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
                  )}
                </div>
              </Panel>
    </>
  );
}
