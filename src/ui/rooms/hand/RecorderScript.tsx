import { useState } from 'preact/hooks';
import { loc, t } from '../../../i18n';
import { renderColorizedCards } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { TextField } from '../../kit/input/TextField';
import { cx } from '../../kit/state';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';
import { formatCardGlyph, formatCompactActionCode } from './handRoomFormat';

/** Changing the chosen action; what follows it is kept as far as it still makes sense. */
function ActionEditor({ model, seq }: { model: HandRoomModel; seq: number }) {
  const { store } = model;
  const [amount, setAmount] = useState('');
  const [dropped, setDropped] = useState(0);
  const action = store.handSnapshotSignal.value.recordedActions.find((a) => a.seq === seq);
  const legal = store.legalActionsAt(seq);
  const restorable = store.canRestoreLineSignal.value;
  if (!action || !legal) return null;

  const change = (type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in', toMilliBb: number | null) => {
    const result = store.changeAction(seq, type, toMilliBb);
    if (result.ok) {
      setDropped(result.dropped);
      setAmount('');
    }
  };
  const simple = (
    [
      ['fold', legal.fold.available, t('recorder.tickets.fold')],
      ['check', legal.check.available, t('recorder.tickets.check')],
      ['call', legal.call.available, t('recorder.tickets.call')],
      ['all_in', legal.allIn.available, t('recorder.tickets.allIn')],
    ] as const
  ).filter(([type, available]) => available && type !== action.type);
  const sized = legal.bet.available ? 'bet' : legal.raise.available ? 'raise' : null;
  const units = Number(amount.replace(',', '.'));

  return (
    <div className={styles.editRow}>
      <span className={styles.scriptHint}>{t('recorder.edit.title', { seat: action.positionLabel })}</span>
      {simple.map(([type, , label]) => (
        <Button key={type} onClick={() => change(type, null)}>
          {label}
        </Button>
      ))}
      {sized && (
        <TextField
          value={amount}
          onValueChange={setAmount}
          onSubmit={() => change(sized, Math.round(units * 10) * 100)}
          ariaLabel={t('recorder.edit.amount')}
          placeholder={t('recorder.edit.amount')}
          submitLabel={t(sized === 'bet' ? 'recorder.tickets.bet' : 'recorder.tickets.raise')}
          submitDisabled={!(units > 0)}
          error={store.shorthandErrorSignal.value ? t('recorder.edit.refused') : undefined}
        />
      )}
      {restorable && (
        <>
          {dropped > 0 && <span className={styles.scriptHint}>{t('recorder.edit.dropped', { count: dropped })}</span>}
          <Button onClick={() => store.restoreLine()}>{t('recorder.edit.restore')}</Button>
        </>
      )}
    </div>
  );
}

/** The line so far, street by street. */
export function RecorderScript({ model }: { model: HandRoomModel }) {
  const { state, effectiveSpr, reachedScriptStreets, upcomingScriptStreets, selectedNoteSeq, latestActionSeq, currentActor, chancePrompt, potText, sprText, actionCount, store } = model;
  return (
    <>
              <section
                className={styles.scriptCard}
                aria-label={loc('Live Hand Script', 'Запись раздачи', 'תמליל יד חי')}
              >
                <div className={styles.scriptHeader}>
                  <div className={styles.scriptTitleGroup}>
                    <span className={styles.scriptEyebrow}>
                      {loc('Live Hand Script', 'Запись раздачи', 'תמליל יד חי')}
                    </span>
                  </div>
                  <div className={styles.scriptMetrics} dir="ltr">
                    <span className={styles.scriptMetricPill}>{potText}</span>
                    {effectiveSpr !== null && (
                      <span className={styles.scriptMetricPill}>{`SPR ${sprText}`}</span>
                    )}
                  </div>
                </div>

                {actionCount === 0 && <p className={styles.scriptHint}>{t('recorder.finish.hint')}</p>}

                <div className={styles.scriptTimeline}>
                  {reachedScriptStreets.map((seg) => (
                    <div
                      key={seg.street}
                      className={cx(styles.scriptRow, seg.isCurrent && styles.scriptRowActive)}
                    >
                      <span
                        className={cx(
                          styles.streetBadge,
                          seg.isCurrent && styles.streetBadgeActive,
                          seg.isCompleted && !seg.isCurrent && styles.streetBadgeDone,
                        )}
                      >
                        {seg.badge}
                      </span>

                      {seg.boardCards.length > 0 && (
                        <span className={styles.scriptBoard} dir="ltr">
                          {seg.boardCards.map((c) => (
                            <span
                              key={c}
                              className={styles.scriptCardGlyph}
                            >
                              {renderColorizedCards(formatCardGlyph(c))}
                            </span>
                          ))}
                        </span>
                      )}

                      <div className={styles.scriptActions} dir="ltr">
                        {seg.actions.length > 0 ? (
                          seg.actions.map((act) => {
                            const isSelected =
                              selectedNoteSeq !== null
                                ? selectedNoteSeq === act.seq
                                : latestActionSeq === act.seq;
                            return (
                              <button
                                key={`seq-${act.seq}`}
                                type="button"
                                className={cx(
                                  styles.scriptActChip,
                                  act.isHero && styles.scriptActHero,
                                  isSelected && styles.scriptActSelected,
                                )}
                                onClick={() => store.selectNoteActionSeq(act.seq)}
                              >
                                <span className={styles.scriptActActor}>{act.positionLabel}</span>
                                <span>{formatCompactActionCode(act)}</span>
                              </button>
                            );
                          })
                        ) : (
                          <span className={styles.scriptEmptyPrompt}>
                            {seg.isCurrent && currentActor
                              ? loc(
                                  `Waiting for ${currentActor.position}…`,
                                  `Ожидание хода ${currentActor.position}…`,
                                  `ממתין למהלך של ${currentActor.position}…`,
                                )
                              : seg.isCurrent && state.phase === 'chance'
                                ? chancePrompt
                                : loc(
                                    'Notebook ready · log actions or type shorthand',
                                    'Блокнот готов · запишите ход или введите шортхенд',
                                    'המחברת מוכנה · תעד פעולות או הקלד קיצור',
                                  )}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}

                  {upcomingScriptStreets.length > 0 && (
                    <div className={styles.scriptUpcomingRow} aria-hidden="true">
                      {upcomingScriptStreets.map((seg) => (
                        <span
                          key={seg.street}
                          className={cx(styles.streetBadge, styles.streetBadgeMuted)}
                        >
                          {seg.badge}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {selectedNoteSeq !== null && <ActionEditor key={selectedNoteSeq} model={model} seq={selectedNoteSeq} />}
              </section>
    </>
  );
}
