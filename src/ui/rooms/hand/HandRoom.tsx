import { handAnswersSignal } from '../../../domain/appearance';
import { loc, t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import { InlineEquityDrawer } from '../equity/InlineEquityDrawer';
import styles from './HandRoom.module.css';
import { useHandRoom } from './handRoomModel';
import { THINKING_REASONS, formatAmountWithUnit, type HandRoomProps } from './handRoomFormat';
import { RecorderAnswers } from './RecorderAnswers';
import { RecorderHeader } from './RecorderHeader';
import { RecorderRules } from './RecorderRules';
import { RecorderTable } from './RecorderTable';
import { RecorderScript } from './RecorderScript';
import { RecorderInput } from './RecorderInput';
export type { HandRoomProps } from './handRoomFormat';

export function HandRoom(props: HandRoomProps) {
  const model = useHandRoom(props);
  const { heroCards, unit, snap, state, activeNote, heroCardRefs, handleCopyScript, copiedNotice, actionCount, rightDeckTab, setRightDeckTab, pickerTarget, setPickerTarget, revealStagedFirst, setRevealStagedFirst, equityOverlayOpen, setEquityOverlayOpen, store } = model;
  const answering = handAnswersSignal.value;
  // The line and the notes. Under the table while answers are on, so an answer that grows moves nothing.
  const deck = (
    <>
      <div className={styles.deckBar}>
        <SegmentedControl<'record' | 'notes'>
          ariaLabel={loc('Record or notes', 'Запись или заметки', 'רישום או הערות')}
          value={rightDeckTab}
          onChange={(v) => setRightDeckTab(v)}
          options={[
            { value: 'record', label: loc('Actions & Line', 'Линия и действия', 'פעולות ומהלך') },
            {
              value: 'notes',
              label:
                activeNote.reasonChip || activeNote.customText.trim() || store.handNoteSignal.value.trim()
                  ? `${loc('Notes & Thinking', 'Заметки и мысли', 'הערות ומחשבות')} · 1`
                  : loc('Notes & Thinking', 'Заметки и мысли', 'הערות ומחשבות'),
            },
          ]}
        />
        <div className={styles.deckRightControls}>
          <span className={styles.stepCounterPill} dir="ltr">
            {actionCount} {loc(actionCount === 1 ? 'action' : 'actions', 'действ.', 'פעולות')}
          </span>
          <Button variant="secondary" confirmed={copiedNotice} onClick={() => void handleCopyScript()}>
            {copiedNotice ? loc('Copied!', 'Скопировано!', 'הועתק!') : t('recorder.actions.copyText')}
          </Button>
        </div>
      </div>

      {rightDeckTab === 'notes' ? (
        <Panel label={t('recorder.thinking.heading')}>
          <div className={styles.thinkingStack}>
            <div className={styles.reasonChips}>
              {THINKING_REASONS.map((reasonId) => (
                <ChipButton
                  key={reasonId}
                  selected={activeNote.reasonChip === reasonId}
                  onToggle={() => store.toggleHeroReasonChip(reasonId)}
                >
                  {t(`recorder.thinking.${reasonId}`)}
                </ChipButton>
              ))}
            </div>
            <TextField
              multiline
              rows={2}
              value={activeNote.customText}
              onValueChange={(next) => store.setHeroCustomNote(next)}
              placeholder={t('recorder.thinking.notePlaceholder')}
              ariaLabel={t('recorder.thinking.noteAria')}
              ltrInput={false}
            />
          </div>

          <PanelSection label={t('recorder.handNote.heading')}>
            <TextField
              multiline
              rows={2}
              ltrInput={false}
              value={store.handNoteSignal.value}
              onValueChange={(next) => store.setHandNote(next)}
              placeholder={t('recorder.handNote.placeholder')}
              ariaLabel={t('recorder.handNote.aria')}
            />
          </PanelSection>
        </Panel>
      ) : (
        <RecorderScript model={model} />
      )}
    </>
  );
  return (
    <div className={styles.room}>
      <RecorderHeader model={model} />

      <RecorderRules model={model} />

      <div className={styles.mainGrid}>
        <div className={styles.column}>
          <RecorderTable model={model} />
          {answering && deck}
        </div>

        <div className={styles.column}>
          <RecorderInput model={model} />

          <RecorderAnswers store={store} />
          {!answering && deck}
        </div>
      </div>

      <CardPicker
        open={pickerTarget !== null}
        title={pickerTarget?.title ?? ''}
        deadCards={
          new Set([
            ...snap.deadCards,
            ...(revealStagedFirst ? [revealStagedFirst] : []),
          ])
        }
        selectedCard={
          pickerTarget?.kind === 'hero' ? heroCards[pickerTarget.slotIndex] : undefined
        }
        returnFocusTo={
          pickerTarget?.kind === 'hero' ? heroCardRefs.current[pickerTarget.slotIndex] : null
        }
        closeOnSelect={
          pickerTarget?.kind === 'hero'
            ? pickerTarget.slotIndex !== 0
            : pickerTarget?.kind !== 'reveal' || Boolean(revealStagedFirst)
        }
        onSelectCard={(card) => {
          if (!pickerTarget) return;
          if (!card) {
            setRevealStagedFirst(null);
            setPickerTarget(null);
            return;
          }
          if (pickerTarget.kind === 'hero') {
            store.setHeroCard(pickerTarget.slotIndex, card);
            if (pickerTarget.slotIndex === 0) {
              setPickerTarget({
                kind: 'hero',
                slotIndex: 1,
                title: t('recorder.setup.cardSlotAria', { slot: 2 }),
              });
              return;
            }
            setPickerTarget(null);
            return;
          }
          if (!revealStagedFirst) {
            setRevealStagedFirst(card);
            setPickerTarget({
              kind: 'reveal',
              playerId: pickerTarget.playerId,
              title: t('recorder.showdown.pickCardTitle', { slot: 2 }),
            });
            return;
          }
          store.revealOpponentHoleCards(pickerTarget.playerId, [revealStagedFirst, card]);
          setRevealStagedFirst(null);
          setPickerTarget(null);
        }}
        onClose={() => {
          setRevealStagedFirst(null);
          setPickerTarget(null);
        }}
      />

      <InlineEquityDrawer
        open={equityOverlayOpen}
        onToggle={() => setEquityOverlayOpen((prev) => !prev)}
        onClose={() => setEquityOverlayOpen(false)}
        heroCards={heroCards[0] && heroCards[1] ? ([heroCards[0], heroCards[1]] as const) : null}
        baseBoard={state.board}
        defaultSource="any"
        priceFacts={
          snap.callEconomics &&
          snap.callEconomics.callCommitmentMilliBb > 0 &&
          snap.callEconomics.requiredRawEquity !== null
            ? {
                requiredPct: Math.round(snap.callEconomics.requiredRawEquity * 1000) / 10,
                callLabel: formatAmountWithUnit(snap.callEconomics.callCommitmentMilliBb, unit),
                potLabel: formatAmountWithUnit(
                  snap.callEconomics.actorContestablePotAfterCallMilliBb,
                  unit,
                ),
              }
            : null
        }
      />
    </div>
  );
}
