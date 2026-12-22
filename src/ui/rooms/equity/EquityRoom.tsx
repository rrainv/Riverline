import { startTour } from '../../../domain/onboarding/onboardingPrefs';
import { loc, t } from '../../../i18n';
import { TeacherStrip, type TeacherBullet } from '../../kit/teacher-strip/TeacherStrip';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import {
  formatCardGlyph,
} from './equityFormatters';
import { SavedMatchupsView } from './SavedMatchupsView';
import styles from './EquityRoom.module.css';
import { type EquityRoomProps, useEquityRoom } from './equityRoomModel';
import { EquityHeader } from './EquityHeader';
import { EquityPlayersPanel } from './EquityPlayersPanel';
import { EquityBoardPanel } from './EquityBoardPanel';
import { EquityRangeInsights } from './EquityRangeInsights';
import { EquityInspector } from './EquityInspector';
export type { EquityRoomProps } from './equityRoomModel';

export function EquityRoom(props: EquityRoomProps) {
  const model = useEquityRoom(props);
  const { activeTab, effBoard, players, equitySnap, deadCards, slotButtonRefs, deadCardBtnRef, heroComputed, heroEquityPct, boardTextureTags, outsAnalysis, pickerSlot, setPickerSlot, playerCardPicker, setPlayerCardPicker, deadCardPickerOpen, setDeadCardPickerOpen, store } = model;
  return (
    <section
      className={styles.room}
      aria-labelledby="equity-room-heading"
      aria-busy={equitySnap.status === 'calculating'}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && pickerSlot === null && store.stepBackWithEscape()) {
          e.preventDefault();
        }
      }}
    >
      <EquityHeader model={model} />

      {activeTab === 'saved' ? (
        <SavedMatchupsView store={store} />
      ) : (
        <>
          {(() => {
            const heroEqPct =
              equitySnap.status === 'ready' && heroComputed ? heroEquityPct : null;
            const winOutsCount = outsAnalysis?.winningOuts?.count ?? 0;
            const isAhead = heroEqPct !== null && heroEqPct >= 52;
            const isBehind = heroEqPct !== null && heroEqPct <= 42;
            const mood = isAhead ? 'approving' : isBehind ? 'curious' : 'speaking';
            const accent = isAhead ? 'emerald' : isBehind ? 'coral' : 'brass';

            const message =
              heroEqPct === null
                ? loc(
                    'Add a hero hand and villain range to see exact equity, clean outs, and which turn/river cards flip the pot.',
                    'Добавьте руку героя и диапазон оппонента, чтобы увидеть точное эквити, чистые ауты и опасные ранауты.',
                    'הוסף יד להירו וטווח ליריב כדי לראות אקוויטי מדויק, אאוטים נקיים וקלפי ראנאאוט מכריעים.',
                  )
                : isAhead
                  ? loc(
                      `Hero is ahead at ${heroEqPct.toFixed(1)}% equity${winOutsCount > 0 ? ` with ${winOutsCount} clean outs` : ''}. Check the Runouts matrix on the right to spot scare cards that flip equity.`,
                      `Герой впереди (${heroEqPct.toFixed(1)}% эквити)${winOutsCount > 0 ? ` и имеет ${winOutsCount} чистых аутов` : ''}. Проверьте матрицу ранаутов справа, чтобы видеть опасные карты.`,
                      `הירו ביתרון עם ${heroEqPct.toFixed(1)}% אקוויטי${winOutsCount > 0 ? ` ו-${winOutsCount} אאוטים נקיים` : ''}. בדוק במטריצת הראנאאוטים אילו קלפים הופכים את המצב.`,
                    )
                  : isBehind
                    ? loc(
                        `Hero trails at ${heroEqPct.toFixed(1)}% equity${winOutsCount > 0 ? ` with ${winOutsCount} clean outs` : ''}. Use Pot Price & EV to check whether implied odds or fold equity justify continuing.`,
                        `Герой позади (${heroEqPct.toFixed(1)}% эквити)${winOutsCount > 0 ? `, есть ${winOutsCount} чистых аутов` : ''}. Откройте «Цена банка и EV», чтобы проверить имплайды и фолд-эквити.`,
                        `הירו בפיגור עם ${heroEqPct.toFixed(1)}% אקוויטי${winOutsCount > 0 ? ` ו-${winOutsCount} אאוטים נקיים` : ''}. בדוק ב-Pot Price & EV האם מחיר הקופה מצדיק המשך.`,
                      )
                    : loc(
                        `Near coin-flip at ${heroEqPct.toFixed(1)}% equity. Position, fold equity, and next-card volatility decide who captures the pot.`,
                        `Почти коинфлип (${heroEqPct.toFixed(1)}% эквити). Позиция, фолд-эквити и волатильность следующей карты решают исход банка.`,
                        `כמעט קוינפליפ ב-${heroEqPct.toFixed(1)}% אקוויטי. פוזיציה, פולד-אקוויטי ותנודתיות הקלף הבא יכריעו.`,
                      );

            const bullets: TeacherBullet[] = [
              {
                label: loc('Current edge', 'Текущий перевес', 'יתרון נוכחי'),
                detail:
                  heroEqPct !== null
                    ? `${heroEqPct.toFixed(1)}% (${players.length} ${loc('players', 'игроков', 'שחקנים')})`
                    : '—',
              },
              {
                label: loc('Board & outs', 'Доска и ауты', 'בורד ואאוטים'),
                detail: `${effBoard.length > 0 ? effBoard.map(formatCardGlyph).join(' ') : loc('Preflop', 'Префлоп', 'פרפלופ')}${boardTextureTags.length > 0 ? ` · ${boardTextureTags.slice(0, 2).join(', ')}` : ''}${winOutsCount > 0 ? ` · ${winOutsCount} ${loc('outs', 'аутов', 'אאוטים')}` : ''}`,
              },
              {
                label: loc('Next step', 'Следующий шаг', 'הצעד הבא'),
                detail: loc(
                  'Step through green/red cards in Runouts or send this exact board straight to the DCFR Solver.',
                  'Пройдитесь по зелёным/красным картам в ранаутах или отправьте эту доску прямо в DCFR солвер.',
                  'עבור על קלפים ירוקים/אדומים בראנאאוטים או שלח את הלוח ישירות לסולבר ה-DCFR.',
                ),
              },
            ];

            return (
              <TeacherStrip
                mood={mood}
                accent={accent}
                eyebrow={loc('Equity Teacher', 'Наставник · Эквити', 'מורה · אקוויטי')}
                showMe={{ label: t('tour.showMe'), onClick: () => startTour('equity-ranges') }}
                message={message}
                bullets={bullets}
                compact
              />
            );
          })()}
          <div className={styles.mainGrid}>
          <div className={styles.column}>
            <EquityPlayersPanel model={model} />

            <EquityBoardPanel model={model} />

            {/* Interactive Live KPI Strip: advertises all 4 analytical views with live numbers */}
            <EquityRangeInsights model={model} />
          </div>

          <EquityInspector model={model} />
        </div>
        </>
      )}

      <CardPicker
        open={pickerSlot !== null}
        onClose={() => setPickerSlot(null)}
        title={t('equity.board.slotTitle', { slot: (pickerSlot ?? 0) + 1 })}
        deadCards={deadCards}
        selectedCard={pickerSlot !== null ? (effBoard[pickerSlot] ?? null) : null}
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        returnFocusTo={pickerSlot !== null ? slotButtonRefs.current[pickerSlot] ?? null : null}
        onSelectCard={(card) => {
          if (pickerSlot !== null) {
            store.setBoardSlotCard(pickerSlot, card);
          }
        }}
      />

      <CardPicker
        open={playerCardPicker !== null}
        onClose={() => setPlayerCardPicker(null)}
        title={t('kit.equity.editCardSlot', {
          who: players.find((p) => p.id === playerCardPicker?.playerId)?.label ?? 'Player',
          slot: (playerCardPicker?.slotIndex ?? 0) + 1,
        })}
        deadCards={deadCards}
        selectedCard={
          playerCardPicker
            ? (players.find((p) => p.id === playerCardPicker.playerId)?.cards?.[
                playerCardPicker.slotIndex
              ] ?? null)
            : null
        }
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        returnFocusTo={playerCardPicker?.anchor ?? null}
        onSelectCard={(card) => {
          if (playerCardPicker && card) {
            store.setPlayerCard(playerCardPicker.playerId, playerCardPicker.slotIndex, card);
          }
        }}
      />
      <CardPicker
        open={deadCardPickerOpen}
        onClose={() => setDeadCardPickerOpen(false)}
        title={t('equity.deadCards.pickerTitle')}
        deadCards={deadCards}
        selectedCard={null}
        clearLabel={t('equity.deadCards.clearBtn')}
        closeLabel={t('equity.board.closePicker')}
        returnFocusTo={deadCardBtnRef.current}
        onSelectCard={(card) => {
          if (card) {
            store.addDeadCard(card);
          }
          setDeadCardPickerOpen(false);
        }}
      />
    </section>
  );
}
