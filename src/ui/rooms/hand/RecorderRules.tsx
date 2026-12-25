import type { RecordedSeatCount } from '../../../domain/storage/types';
import { toRecordedSeatCount } from '../../../domain/storage/types';
import { activeGameSettingsSignal } from '../../../domain/gameSettings';
import {
  RECORDER_ANTE_MODES,
  RECORDER_BLIND_PRESETS,
  RECORDER_STACK_DEPTHS_BB,
} from '../../../domain/hand';
import { navigateTo, settingsSectionSignal } from '../../../domain/shellState';
import { t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { Panel } from '../../kit/panel/Panel';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';

/** Table rules: game, seats, blinds, stacks, ante. */
export function RecorderRules({ model }: { model: HandRoomModel }) {
  const { tablePreset, seatCount, tablePresetOptions, seatCountOptions, startingStackBb, seatStackOverrides, anteMode, unit, snap, rulesOpen, store } = model;
  return (
    <>
      {rulesOpen && (
        <Panel title={t('recorder.rules.heading')}>
          <div className={styles.rulesSyncRow}>
            <SegmentedControl
              ariaLabel={t('recorder.preset.label')}
              options={tablePresetOptions}
              value={tablePreset}
              onChange={(next) => store.setTablePreset(next)}
            />
            <SegmentedControl
              ariaLabel={t('recorder.seats.label')}
              options={seatCountOptions}
              value={String(seatCount)}
              onChange={(next) => store.setSeatCount(Number(next) as RecordedSeatCount)}
            />
            <Button
              variant="secondary"
              onClick={() => {
                const gs = activeGameSettingsSignal.value;
                store.setSeatCount(toRecordedSeatCount(gs.tableSize));
                const closestDepth = RECORDER_STACK_DEPTHS_BB.reduce((best, cand) =>
                  Math.abs(cand - gs.defaultStackBb) < Math.abs(best - gs.defaultStackBb)
                    ? cand
                    : best,
                );
                store.setStartingStackBb(closestDepth);
                const mappedAnte =
                  gs.anteMode === 'bb_ante'
                    ? 'bb_ante_1'
                    : gs.anteMode === 'per_seat'
                      ? 'per_player_0_2'
                      : 'none';
                store.setAnteMode(mappedAnte);
              }}
            >
              {t('recorder.rules.syncGameRulesBtn', { name: activeGameSettingsSignal.value.name })}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                settingsSectionSignal.value = 'game';
                navigateTo('settings');
              }}
            >
              {t('settings.tab.game')}
            </Button>
          </div>
          <div className={styles.rulesGrid}>
            <div className={styles.rulesGroup}>
              <span className={styles.microLabel}>{t('recorder.rules.stackLabel')}</span>
              <div className={styles.rulesChipsRow}>
                {RECORDER_STACK_DEPTHS_BB.map((depth) => (
                  <ChipButton
                    key={depth}
                    selected={startingStackBb === depth}
                    onToggle={() => store.setStartingStackBb(depth)}
                  >
                    <PokerNotation>{`${depth} ${unit}`}</PokerNotation>
                  </ChipButton>
                ))}
              </div>
            </div>

            <div className={styles.rulesGroup}>
              <span className={styles.microLabel}>{t('recorder.rules.blindsLabel')}</span>
              <div className={styles.rulesChipsRow}>
                {RECORDER_BLIND_PRESETS.map((blind) => (
                  <ChipButton
                    key={blind}
                    selected={store.blindPresetSignal.value === blind}
                    onToggle={() => store.setBlindPreset(blind)}
                  >
                    <PokerNotation>{blind}</PokerNotation>
                  </ChipButton>
                ))}
              </div>
            </div>

            <div className={styles.rulesGroup}>
              <span className={styles.microLabel}>{t('recorder.rules.anteLabel')}</span>
              <div className={styles.rulesChipsRow}>
                {RECORDER_ANTE_MODES.map((mode) => (
                  <ChipButton
                    key={mode}
                    selected={anteMode === mode}
                    onToggle={() => store.setAnteMode(mode)}
                  >
                    {t(`recorder.rules.ante.${mode}`)}
                  </ChipButton>
                ))}
              </div>
            </div>

            <div className={styles.rulesGroup}>
              <span className={styles.microLabel}>{t('recorder.rules.seatStacksLabel')}</span>
              <div className={styles.rulesChipsRow}>
                {snap.availablePositions.map((pos) => {
                  const seatStackBb = seatStackOverrides[pos.seatIndex] ?? startingStackBb;
                  const isOverridden = seatStackOverrides[pos.seatIndex] !== undefined;
                  return (
                    <ChipButton
                      key={pos.seatIndex}
                      selected={isOverridden}
                      onToggle={() => {
                        const curIdx = RECORDER_STACK_DEPTHS_BB.indexOf(
                          seatStackBb as (typeof RECORDER_STACK_DEPTHS_BB)[number],
                        );
                        const nextDepth =
                          RECORDER_STACK_DEPTHS_BB[
                            (curIdx + 1 + RECORDER_STACK_DEPTHS_BB.length) %
                              RECORDER_STACK_DEPTHS_BB.length
                          ]!;
                        store.setSeatStackOverrideBb(pos.seatIndex, nextDepth);
                      }}
                    >
                      <PokerNotation>
                        {t('recorder.rules.seatStackItem', {
                          position: pos.position,
                          stack: seatStackBb,
                          unit,
                        })}
                      </PokerNotation>
                    </ChipButton>
                  );
                })}
                {Object.keys(seatStackOverrides).length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      for (const pos of snap.availablePositions) {
                        store.setSeatStackOverrideBb(pos.seatIndex, null);
                      }
                    }}
                  >
                    {t('recorder.rules.resetStacks')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Panel>
      )}
    </>
  );
}
