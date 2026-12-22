import { t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { BoardTextureTerm } from '../../kit/hover-card/SmartHoverCard';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { PopoverMenu } from '../../kit/overlay/PopoverMenu';
import { cx } from '../../kit/state';
import {
  formatCardGlyph,
} from './equityFormatters';
import styles from './EquityRoom.module.css';
import { type EquityRoomModel } from './equityRoomModel';

/** The board and the river distribution. */
export function EquityBoardPanel({ model }: { model: EquityRoomModel }) {
  const { board, effBoard, slotButtonRefs, randomBtnRef, keepHero, keepVillains, keepBoard, heroPlayer, boardTextureTags, setPickerSlot, randomMenuOpen, setRandomMenuOpen, store } = model;
  return (
    <>
            <Panel tourAnchor="equity-board" title={t('equity.riverDist.heading')}>
              <div className={styles.boardBand}>
                <div className={styles.boardRow}>
                  <div className={styles.boardFeltStrip} data-audit-allow="true">
                    <div className={styles.boardSlots} dir="ltr" role="group" aria-label={t('equity.board.label')}>
                      {[0, 1, 2, 3, 4].map((slotIdx) => {
                        const card = effBoard[slotIdx];
                        const isBaseOrTurnSlot = slotIdx < 3 ? board[slotIdx] : effBoard[slotIdx];
                        return (
                          <button
                            key={slotIdx}
                            ref={(el) => {
                              slotButtonRefs.current[slotIdx] = el;
                            }}
                            type="button"
                            className={cx(
                              styles.boardSlotBtn,
                              slotIdx >= 3 && styles.boardSlotStreetGap,
                            )}
                            aria-label={
                              isBaseOrTurnSlot
                                ? `${t('equity.board.slotTitle', { slot: slotIdx + 1 })}: ${formatCardGlyph(isBaseOrTurnSlot)}`
                                : t('equity.board.slotTitle', { slot: slotIdx + 1 })
                            }
                            onClick={() => setPickerSlot(slotIdx)}
                          >
                            <PlayingCard
                              size="standard"
                              state={card ? 'face' : 'slot'}
                              card={card}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.boardActions}>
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
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.dealRandomBoard('current');
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('random.boardCurrent')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.dealRandomBoard('flop');
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('random.boardFlop')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.dealRandomBoard('turn');
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('random.boardTurn')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.dealRandomBoard('river');
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('random.boardRiver')}
                        </button>
                        {heroPlayer && (
                          <button
                            type="button"
                            role="menuitem"
                            className={styles.randomMenuItem}
                            onClick={() => {
                              store.randomizePlayer(heroPlayer.id);
                              setRandomMenuOpen(false);
                            }}
                          >
                            {t('random.heroCards')}
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.randomMenuItem}
                          onClick={() => {
                            store.randomizeVillains();
                            setRandomMenuOpen(false);
                          }}
                        >
                          {t('random.villainHands')}
                        </button>

                        <div className={styles.randomMenuDivider} />

                        <div className={styles.randomMenuSection}>
                          <span className={styles.randomMenuLabel}>{t('random.locksHeading')}</span>
                          <div className={styles.randomKeepsRow}>
                            <ChipButton
                              selected={keepHero}
                              onToggle={() => store.setRandomKeep('hero', !keepHero)}
                            >
                              {t('equity.random.keepHero')}
                            </ChipButton>
                            <ChipButton
                              selected={keepVillains}
                              onToggle={() => store.setRandomKeep('villains', !keepVillains)}
                            >
                              {t('equity.random.keepVillains')}
                            </ChipButton>
                            <ChipButton
                              selected={keepBoard}
                              onToggle={() => store.setRandomKeep('board', !keepBoard)}
                            >
                              {t('equity.random.keepBoard')}
                            </ChipButton>
                          </div>
                          <Button
                            variant="primary"
                            onClick={() => {
                              store.randomizeMatchup();
                              setRandomMenuOpen(false);
                            }}
                          >
                            {t('random.fullMatchup')}
                          </Button>
                        </div>
                      </PopoverMenu>
                    </div>

                    <Button
                      variant="secondary"
                      disabled={board.length === 0 && !store.turnCardSignal.value}
                      onClick={() => store.clearBoard()}
                    >
                      {t('equity.board.clear')}
                    </Button>
                  </div>
                </div>
              </div>

              {boardTextureTags.length > 0 && (
                <div className={styles.blockerChipRow} aria-label={t('equity.texture.aria')}>
                  {boardTextureTags.map((tag) => (
                    <BoardTextureTerm key={tag} tag={tag}>
                      <Chip>{t(`equity.texture.${tag}` as never)}</Chip>
                    </BoardTextureTerm>
                  ))}
                </div>
              )}
            </Panel>
    </>
  );
}
