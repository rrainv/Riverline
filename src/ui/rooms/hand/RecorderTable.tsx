import { formatPercent, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Kbd } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FeltTable } from '../../kit/felt-table/FeltTable';
import { Panel } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { PopoverMenu } from '../../kit/overlay/PopoverMenu';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './HandRoom.module.css';
import { type HandRoomModel } from './handRoomModel';
import { formatAmountWithUnit } from './handRoomFormat';

/** Hero's setup and the felt. */
export function RecorderTable({ model }: { model: HandRoomModel }) {
  const { seatCount, heroSeatIndex, heroCards, unit, snap, state, heroCardRefs, randomBtnRef, allowCardMotion, activeMotion, positionOptions, tableSeats, boardSpecs, displayPotMilliBb, canOpenInEquity, handleOpenInEquity, setPickerTarget, randomMenuOpen, setRandomMenuOpen, shortcuts, equityOverlayOpen, setEquityOverlayOpen, store } = model;
  return (
    <>
        <div className={styles.column}>
          <Panel>
            <div className={styles.setupBar}>
              <div className={styles.setupGroup}>
                <span className={styles.microLabel}>{t('recorder.setup.heroPosition')}</span>
                <SegmentedControl
                  ariaLabel={t('recorder.setup.heroPosition')}
                  options={positionOptions}
                  value={String(heroSeatIndex)}
                  onChange={(next) => store.setHeroSeatIndex(Number(next))}
                />
              </div>

              <div className={styles.setupGroup}>
                <span className={styles.microLabel}>{t('recorder.setup.heroCards')}</span>
                <div className={styles.heroCardsRow}>
                  {([0, 1] as const).map((slotIdx) => (
                    <button
                      key={slotIdx}
                      ref={(el) => {
                        heroCardRefs.current[slotIdx] = el;
                      }}
                      type="button"
                      className={styles.cardSlotButton}
                      aria-label={t('recorder.setup.cardSlotAria', { slot: slotIdx + 1 })}
                      onClick={() =>
                        setPickerTarget({
                          kind: 'hero',
                          slotIndex: slotIdx,
                          title: t('recorder.setup.cardSlotAria', { slot: slotIdx + 1 }),
                        })
                      }
                    >
                      <PlayingCard card={heroCards[slotIdx]} size="small" hoverLift />
                    </button>
                  ))}
                  <div className={styles.randomMenuWrap}>
                    <Button
                      buttonRef={(el) => {
                        randomBtnRef.current = el;
                      }}
                      variant="secondary"
                      onClick={() => setRandomMenuOpen((open) => !open)}
                    >
                      {t('random.menuButton')}
                    </Button>
                    <PopoverMenu
                      open={randomMenuOpen}
                      onClose={() => setRandomMenuOpen(false)}
                      anchorEl={randomBtnRef.current}
                      width={220}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.randomMenuItem}
                        onClick={() => {
                          store.randomizeHeroCards();
                          setRandomMenuOpen(false);
                        }}
                      >
                        {t('random.heroCards')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.randomMenuItem}
                        onClick={() => {
                          const nextSeat =
                            (heroSeatIndex + 1 + Math.floor(Math.random() * Math.max(1, seatCount - 1))) %
                            seatCount;
                          store.setHeroSeatIndex(nextSeat);
                          setRandomMenuOpen(false);
                        }}
                      >
                        {t('random.heroPosition')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.randomMenuItem}
                        onClick={() => {
                          const nextSeat =
                            (heroSeatIndex + 1 + Math.floor(Math.random() * Math.max(1, seatCount - 1))) %
                            seatCount;
                          store.setHeroSeatIndex(nextSeat);
                          store.randomizeHeroCards();
                          setRandomMenuOpen(false);
                        }}
                      >
                        {t('random.heroBoth')}
                      </button>
                      {state.phase === 'chance' && (
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.dealRandomPendingStreet();
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('recorder.board.randomStreet')}
                        </button>
                      )}
                    </PopoverMenu>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.tableBox}>
              <FeltTable
                mode="hand"
                seats={tableSeats}
                activeSeatId={state.phase === 'betting' ? (state.actingPlayerId ?? undefined) : undefined}
                pot={displayPotMilliBb / 1000}
                potUnit={unit}
                board={boardSpecs}
                chipsToPotTrigger={allowCardMotion ? activeMotion.chipTrigger : 0}
                chipsToPotSeats={[...activeMotion.chipSeats]}
                ariaLabel={t('recorder.table.aria')}
              />

              <div className={styles.feltReadoutBar}>
                <div className={styles.readoutTextGroup}>
                  <span>
                    {tNodes('recorder.table.potReadout', {
                      pot: <PokerNotation>{formatAmountWithUnit(displayPotMilliBb, unit)}</PokerNotation>,
                    })}
                  </span>
                  {snap.callEconomics && snap.callEconomics.callCommitmentMilliBb > 0 && (
                    <span>
                      {tNodes('recorder.table.toCallReadout', {
                        amount: (
                          <PokerNotation>
                            {formatAmountWithUnit(snap.callEconomics.callCommitmentMilliBb, unit)}
                          </PokerNotation>
                        ),
                      })}
                      {snap.callEconomics.requiredRawEquity !== null ? (
                        <>
                          {' · '}
                          <PokerTerm term="pot_odds">
                            {t('recorder.table.requiredEquityReadout', {
                              pct: formatPercent(snap.callEconomics.requiredRawEquity, 1),
                            })}
                          </PokerTerm>
                        </>
                      ) : (
                        ''
                      )}
                    </span>
                  )}
                </div>
                <div className={styles.toolbarActions}>
                  <ChipButton selected={equityOverlayOpen} onToggle={() => setEquityOverlayOpen((prev) => !prev)}>
                    {t('equityOverlay.trigger')} <Kbd>{shortcuts.inlineEquity}</Kbd>
                  </ChipButton>
                  {canOpenInEquity && (
                    <Button variant="secondary" onClick={handleOpenInEquity}>
                      {t('recorder.actions.openInEquity')}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Panel>
        </div>
    </>
  );
}
