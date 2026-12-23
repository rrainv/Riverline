import {
  deleteVillainProfile,
  saveVillainProfile,
} from '../../../domain/profiles/villainProfiles';
import {
  buildRangeMatrixMask,
  parsePlayerHandInput,
} from '../../../domain/shorthand';
import { getSharedStrategyStore } from '../../../domain/strategy';
import { createStrategyContext } from '../../../engine-api';
import { formatNumber, formatPercent, t, tNodes, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton } from '../../kit/choice/Choice';
import { EquityList, EquityRow } from '../../kit/equity-row/EquityRow';
import { TextField } from '../../kit/input/TextField';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import {
  formatCardGlyph,
  formatCategoryLabel,
  formatDraftPreview,
  formatRightNowFact,
} from './equityFormatters';
import styles from './EquityRoom.module.css';
import { ALL_CATEGORIES, MATRIX_RANKS, matrixCellClass, kindBadgeLabel, type EquityRoomModel } from './equityRoomModel';

/** One row per player: hand or range, and equity. */
export function EquityPlayersPanel({ model }: { model: EquityRoomModel }) {
  const { players, equitySnap, density, draftInput, draftPreview, villainProfiles, deadCardBtnRef, customDeadCards, toggleExpandedRow, heroEquityPct, engineClient, addErrorNode, setPlayerCardPicker, editingPlayerId, setEditingPlayerId, editPlayerText, setEditPlayerText, newProfileName, setNewProfileName, expandedRows, setDeadCardPickerOpen, matrixWeightBrush, setMatrixWeightBrush, store } = model;
  // Numbers the villain rows in the order they are drawn.
  let villainCounter = 0;
  return (
    <>
            <Panel tourAnchor="equity-rows">
              <div className={styles.playersScrollBox}>
                <EquityList rowKeys={players.map((p) => p.id)}>
                {players.map((entry) => {
                  if (!entry.isHero) villainCounter += 1;
                  const computed = equitySnap.players[entry.id];
                  const isExpanded = expandedRows.has(entry.id);
                  const whoLabel = entry.isHero
                    ? t('equity.row.hero')
                    : t('equity.row.villain', { index: villainCounter });

                  const cardProps =
                    entry.inputKind === 'exact' && entry.cards
                      ? [{ card: entry.cards[0] }, { card: entry.cards[1] }]
                      : undefined;

                  const matrixMask =
                    entry.inputKind === 'range' && entry.handClasses
                      ? buildRangeMatrixMask(entry.handClasses)
                      : undefined;

                  const isEditingThisRow = editingPlayerId === entry.id;
                  const showDrawer = isExpanded || isEditingThisRow;

                  const toggleMatrixClass = (handClass: string) => {
                    const parsedCurrent =
                      entry.inputKind === 'range'
                        ? parsePlayerHandInput(editPlayerText || entry.rawInput, {
                            deadCards: [],
                            engine: engineClient,
                          })
                        : null;
                    const weightMap = new Map<string, number>();
                    if (parsedCurrent && parsedCurrent.ok && parsedCurrent.kind === 'range') {
                      for (const hc of parsedCurrent.handClasses) {
                        weightMap.set(hc, parsedCurrent.handClassWeights[hc] ?? 1);
                      }
                    } else if (entry.inputKind === 'range' && entry.handClasses) {
                      for (const hc of entry.handClasses) {
                        weightMap.set(hc, 1);
                      }
                    }
                    const existingWeight = weightMap.get(handClass);
                    if (
                      existingWeight !== undefined &&
                      Math.abs(existingWeight - matrixWeightBrush) < 0.01
                    ) {
                      weightMap.delete(handClass);
                    } else {
                      weightMap.set(handClass, matrixWeightBrush);
                    }
                    const nextStr =
                      weightMap.size > 0
                        ? [...weightMap.entries()]
                            .map(([hc, w]) => (w < 0.9999 ? `${hc}:${Math.round(w * 100)}%` : hc))
                            .join(', ')
                        : 'any';
                    setEditPlayerText(nextStr);
                    store.updatePlayerInput(entry.id, nextStr);
                  };

                  const expandedNode = showDrawer ? (
                    <div className={styles.drawerBody}>
                      {isEditingThisRow && (
                        <div className={styles.rowEditorBox}>
                          <div className={styles.rowEditorHeader}>
                            <span className={styles.blockerSubheading}>
                              {t('equity.editor.heading', { who: whoLabel })}
                            </span>
                            <div className={styles.rowEditorPresets}>
                              <ChipButton
                                selected={entry.inputKind === 'any'}
                                onToggle={() => {
                                  setEditPlayerText('any');
                                  store.updatePlayerInput(entry.id, 'any');
                                }}
                              >
                                {t('equity.editor.presetAny')}
                              </ChipButton>
                              <ChipButton
                                selected={false}
                                onToggle={() => {
                                  const next = 'QQ+, AKs, AQs, AKo';
                                  setEditPlayerText(next);
                                  store.updatePlayerInput(entry.id, next);
                                }}
                              >
                                {t('equity.editor.presetTop15')}
                              </ChipButton>
                              <ChipButton
                                selected={false}
                                onToggle={() => {
                                  const next = '77+, ATs+, KQs, AJo+, KQo';
                                  setEditPlayerText(next);
                                  store.updatePlayerInput(entry.id, next);
                                }}
                              >
                                {t('equity.editor.presetTop25')}
                              </ChipButton>
                              <ChipButton
                                selected={false}
                                onToggle={() => {
                                  const next = '22+, A2s+, K9s+, Q9s+, J9s+, T9s, A9o+, KTo+, QJo';
                                  setEditPlayerText(next);
                                  store.updatePlayerInput(entry.id, next);
                                }}
                              >
                                {t('equity.editor.presetTop40')}
                              </ChipButton>
                              <ChipButton
                                selected={false}
                                onToggle={() => {
                                  const strat = getSharedStrategyStore();
                                  const ctx = createStrategyContext({
                                    tableSize: 6,
                                    stackDepthBb: 100,
                                    decisionFamily: 'preflop_rfi',
                                    position: 'BTN',
                                  });
                                  const proj = engineClient.sync.projectStrategyMatrix(
                                    ctx,
                                    strat.evidenceSignal.value,
                                  );
                                  const opened = proj.ok
                                    ? proj.data.cells
                                        .filter((c) => c.dominantAction === 'raise')
                                        .map((c) => c.handClass)
                                    : [];
                                  const next = opened.length > 0 ? opened.join(', ') : '22+, A2s+, K9s+, Q9s+, J9s+, T9s, A9o+, KTo+, QJo';
                                  setEditPlayerText(next);
                                  store.updatePlayerInput(entry.id, next);
                                }}
                              >
                                {t('equity.editor.loadBtnPlan')}
                              </ChipButton>
                              {villainProfiles.map((prof) => (
                                <span key={prof.id} className={styles.profileChipWrap}>
                                  <ChipButton
                                    selected={editPlayerText.trim() === prof.rangeText}
                                    onToggle={() => {
                                      setEditPlayerText(prof.rangeText);
                                      store.updatePlayerInput(entry.id, prof.rangeText);
                                    }}
                                  >
                                    {prof.name}
                                  </ChipButton>
                                  {!prof.builtIn && (
                                    <button
                                      type="button"
                                      className={styles.profileDeleteBtn}
                                      aria-label={loc(`Remove ${prof.name}`, `Удалить ${prof.name}`, `הסר את ${prof.name}`)}
                                      onClick={() => deleteVillainProfile(prof.id)}
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div className={styles.saveProfileRow}>
                            <input
                              type="text"
                              className={styles.saveProfileInput}
                              value={newProfileName}
                              placeholder={t('equity.profiles.namePlaceholder')}
                              aria-label={t('equity.profiles.namePlaceholder')}
                              onInput={(e) => setNewProfileName((e.target as HTMLInputElement).value)}
                            />
                            <Button
                              variant="secondary"
                              disabled={!editPlayerText.trim()}
                              onClick={() => {
                                const targetName = newProfileName.trim() || whoLabel;
                                if (saveVillainProfile(targetName, editPlayerText)) {
                                  setNewProfileName('');
                                }
                              }}
                            >
                              {t('equity.profiles.saveBtn')}
                            </Button>
                          </div>

                          <TextField
                            value={editPlayerText}
                            onValueChange={setEditPlayerText}
                            onSubmit={() => {
                              if (store.updatePlayerInput(entry.id, editPlayerText)) {
                                setEditingPlayerId(null);
                              }
                            }}
                            placeholder={t('equity.editor.inputPlaceholder')}
                            ariaLabel={t('equity.editor.heading', { who: whoLabel })}
                            submitLabel={t('equity.editor.apply')}
                            ltrInput
                          />

                          <div className={styles.rowEditorPresets} role="group" aria-label={t('equity.editor.weightBrushAria')}>
                            <span className={styles.mutedHint}>{t('equity.editor.weightBrushLabel')}</span>
                            {([1, 0.75, 0.5, 0.25] as const).map((w) => (
                              <ChipButton
                                key={w}
                                selected={matrixWeightBrush === w}
                                onToggle={() => setMatrixWeightBrush(w)}
                              >
                                <PokerNotation>{`${Math.round(w * 100)}%`}</PokerNotation>
                              </ChipButton>
                            ))}
                          </div>
                          <p className={styles.mutedHint}>{t('equity.editor.matrixHint')}</p>
                          <div className={styles.rangeMatrixGrid} dir="ltr" role="grid">
                            {MATRIX_RANKS.map((_, r) =>
                              MATRIX_RANKS.map((__, c) => {
                                const cls = matrixCellClass(r, c);
                                const active = Boolean(matrixMask?.[r]?.[c]);
                                return (
                                  <button
                                    key={cls}
                                    type="button"
                                    className={cx(
                                      styles.rangeMatrixCell,
                                      active && styles.rangeMatrixCellActive,
                                    )}
                                    aria-pressed={active ? 'true' : 'false'}
                                    onClick={() => toggleMatrixClass(cls)}
                                  >
                                    {cls}
                                  </button>
                                );
                              }),
                            )}
                          </div>
                        </div>
                      )}
                      {computed && (
                        <p className={styles.drawerFact}>
                          {tNodes('equity.row.winsOfRivers', {
                            wins: <PokerNotation>{formatNumber(computed.wins)}</PokerNotation>,
                            total: <PokerNotation>{formatNumber(computed.trials)}</PokerNotation>,
                          })}
                        </p>
                      )}
                      {entry.inputKind === 'range' && entry.handClasses && (
                        <p className={styles.drawerFact}>
                          {tNodes('equity.row.rangeBreakdown', {
                            classes: <PokerNotation>{[...entry.handClasses].slice(0, 10).join(', ')}</PokerNotation>,
                          })}
                        </p>
                      )}
                      {computed && (
                        <div className={styles.drawerBadges}>
                          {ALL_CATEGORIES.filter((cat) => (computed.riverCategoryShares[cat] ?? 0) > 0.01)
                            .sort(
                              (a, b) =>
                                (computed.riverCategoryShares[b] ?? 0) -
                                (computed.riverCategoryShares[a] ?? 0),
                            )
                            .slice(0, 5)
                            .map((cat) => (
                              <span key={cat}>
                                {formatCategoryLabel(cat)}{' '}
                                <PokerNotation>
                                  {formatPercent(computed.riverCategoryShares[cat] ?? 0, 1)}
                                </PokerNotation>
                              </span>
                            ))}
                        </div>
                      )}
                    </div>
                  ) : undefined;

                  const barTone = entry.isHero
                    ? 'accent'
                    : (computed?.equityPct ?? 0) >= heroEquityPct
                      ? 'over'
                      : 'under';

                  return (
                    <EquityRow
                      key={entry.id}
                      id={entry.id}
                      who={whoLabel}
                      whoMeta={kindBadgeLabel(entry)}
                      isHero={entry.isHero}
                      cards={cardProps}
                      rangeLabel={entry.inputKind === 'range' ? entry.canonical : undefined}
                      rangeComboLabel={
                        entry.inputKind === 'range'
                          ? entry.hasPartialWeights && entry.weightedEligibleCombos !== undefined
                            ? t('equity.row.weightedCombosLabel', {
                                weighted: entry.weightedEligibleCombos,
                                count: entry.eligibleCombos,
                              })
                            : t('equity.row.combosLabel', { count: entry.eligibleCombos })
                          : undefined
                      }
                      rangeMatrix={matrixMask}
                      equityPct={computed ? computed.equityPct : 0}
                      previousEquityPct={computed?.previousEquityPct}
                      deltaPct={computed?.deltaPct}
                      barTone={barTone}
                      rightNow={formatRightNowFact(entry, computed)}
                      density={density}
                      expanded={showDrawer}
                      onToggleExpand={() => {
                        if (isEditingThisRow) setEditingPlayerId(null);
                        toggleExpandedRow(entry.id);
                      }}
                      expandedContent={expandedNode}
                      onCardSlotClick={(slotIndex, anchor) => {
                        setPlayerCardPicker({
                          playerId: entry.id,
                          slotIndex,
                          anchor,
                        });
                      }}
                      onEditRow={() => {
                        if (isEditingThisRow) {
                          setEditingPlayerId(null);
                        } else {
                          setEditingPlayerId(entry.id);
                          setEditPlayerText(entry.rawInput);
                        }
                      }}
                      onRandomizeRow={() => store.randomizePlayer(entry.id)}
                      onRemove={players.length > 2 ? () => store.removePlayer(entry.id) : undefined}
                    />
                  );
                })}
                </EquityList>
              </div>

              <div className={styles.addPlayerBox} data-tour="equity-add">
                <TextField
                  value={draftInput}
                  onValueChange={(next) => store.setDraftInput(next)}
                  onSubmit={() => {
                    store.addPlayer();
                  }}
                  placeholder={t('equity.input.placeholder')}
                  ariaLabel={t('equity.input.ariaLabel')}
                  preview={
                    players.length >= 10
                      ? t('equity.input.maxReached')
                      : formatDraftPreview(draftPreview)
                  }
                  error={addErrorNode}
                  submitLabel={t('equity.input.addBtn')}
                  submitDisabled={players.length >= 10 || !draftPreview.ok}
                  disabled={players.length >= 10}
                  ltrInput
                />
              </div>

              <div className={styles.deadCardsRow}>
                <span className={styles.blockerSubheading}>{t('equity.deadCards.label')}</span>
                <div className={styles.blockerChipRow}>
                  {customDeadCards.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={styles.deadCardChipBtn}
                      aria-label={`${t('equity.deadCards.remove')} ${formatCardGlyph(c)}`}
                      onClick={() => store.removeDeadCard(c)}
                    >
                      <PokerNotation>{formatCardGlyph(c)}</PokerNotation>
                      <span aria-hidden="true">{' ×'}</span>
                    </button>
                  ))}
                  <Button
                    buttonRef={(el) => {
                      deadCardBtnRef.current = el;
                    }}
                    variant="secondary"
                    disabled={customDeadCards.length >= 6}
                    onClick={() => setDeadCardPickerOpen(true)}
                  >
                    {t('equity.deadCards.addBtn')}
                  </Button>
                  {customDeadCards.length > 0 && (
                    <Button variant="secondary" onClick={() => store.clearDeadCards()}>
                      {t('equity.deadCards.clearBtn')}
                    </Button>
                  )}
                </div>
              </div>
            </Panel>
    </>
  );
}
