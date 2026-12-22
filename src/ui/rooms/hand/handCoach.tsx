import { formatNumber, loc } from '../../../i18n';
import type { PokerState } from '../../../../engine';
import type { LampMood } from '../../kit/lamp/Lamp';
import { type TeacherBullet } from '../../kit/teacher-strip/TeacherStrip';

import { formatAmountWithUnit, formatStreetLabel } from './handRoomFormat';
/** The one line under the header: where the hand stands and what to enter next. */
interface CoachInput {
  readonly currentActor: PokerState['players'][number] | undefined;
  readonly displayPotMilliBb: number;
  readonly effectiveSpr: number | null;
  readonly effectiveStackMilliBb: number;
  readonly heroPositionLabel: string;
  readonly neededBoardCount: number;
  readonly snap: { readonly recordedActions: readonly unknown[] };
  readonly state: PokerState;
  readonly unit: 'bb' | '₪';
  readonly winnerLabels: string;
}

export function buildLoggerCoach({ currentActor, displayPotMilliBb, effectiveSpr, effectiveStackMilliBb, heroPositionLabel, neededBoardCount, snap, state, unit, winnerLabels }: CoachInput) {
  // Live Logger Coach telemetry (EN / RU / HE)
  const potText = formatAmountWithUnit(displayPotMilliBb, unit);
  const effStackText = formatAmountWithUnit(effectiveStackMilliBb, unit);
  const sprText =
    effectiveSpr !== null ? formatNumber(effectiveSpr, { maximumFractionDigits: 1 }) : null;
  const streetLabel = formatStreetLabel(state.street);
  const actionCount = snap.recordedActions.length;
  const potSprSummary =
    state.street !== 'preflop' && sprText !== null
      ? `${streetLabel} · Pot ${potText} · SPR ${sprText}`
      : `${streetLabel} · Pot ${potText} · ${effStackText} eff.`;
  const potSprSummaryRu =
    state.street !== 'preflop' && sprText !== null
      ? `${streetLabel} · Банк ${potText} · SPR ${sprText}`
      : `${streetLabel} · Банк ${potText} · ${effStackText} эфф.`;
  const potSprSummaryHe =
    state.street !== 'preflop' && sprText !== null
      ? `${streetLabel} · קופה ${potText} · SPR ${sprText}`
      : `${streetLabel} · קופה ${potText} · ${effStackText} אפקטיבי`;

  const loggerCoach: {
    mood: LampMood;
    accent: 'brass' | 'emerald' | 'coral';
    message: string;
    bullets: readonly TeacherBullet[];
  } = (() => {
    const baseBullets: TeacherBullet[] = [
      {
        label: loc('Street & Pot', 'Стрит и банк', 'רחוב וקופה'),
        detail: `${streetLabel} · ${potText} (${actionCount} ${loc('logged', 'записано', 'תועדו')})`,
      },
      {
        label:
          state.street !== 'preflop' && sprText !== null
            ? loc('Effective SPR', 'Эфф. SPR', 'יחס ערימה לקופה')
            : loc('Effective stack', 'Эфф. стек', 'ערימה אפקטיבית'),
        detail: state.terminal.isTerminal
          ? `${loc('Settled', 'Завершена', 'הושלמה')}${winnerLabels ? ` · ${winnerLabels}` : ''}`
          : state.street !== 'preflop' && sprText !== null
            ? `SPR ${sprText} · ${effStackText} ${loc('eff.', 'эфф.', 'אפקטיבי')}`
            : `${effStackText} ${loc('eff.', 'эфф.', 'אפקטיבי')}`,
      },
    ];

    if (state.terminal.isTerminal) {
      return {
        mood: 'celebrating',
        accent: 'emerald',
        message: loc(
          `Clean capture · ${streetLabel}, final pot ${potText} (${actionCount} ${actionCount === 1 ? 'action' : 'actions'}). Ready to save and compare with the solver baseline in Review.`,
          `Отличная запись · ${streetLabel}, итоговый банк ${potText} (${actionCount} действ.). Готово к сохранению и проверке GTO.`,
          `תיעוד נקי · ${streetLabel}, קופה סופית ${potText} (${actionCount} פעולות). מוכן לשמירה ובדיקת GTO.`,
        ),
        bullets: [
          ...baseBullets,
          {
            label: loc('Next step', 'Следующий шаг', 'השלב הבא'),
            detail: loc(
              'Hit Save & Review to compare each street with the solver baseline, or Copy Hand Script to share.',
              'Нажмите «Сохранить и разобрать», чтобы сравнить каждый стрит с базой солвера, или скопируйте запись раздачи.',
              'לחץ על שמור ונתח כדי להשוות כל רחוב לבסיס הסולבר, או העתק את תמליל היד.',
            ),
          },
        ],
      };
    }

    if (state.phase === 'showdown') {
      return {
        mood: 'thinking',
        accent: 'brass',
        message: loc(
          `${streetLabel} · Pot ${potText}. Reveal the remaining opponent cards below to settle the pot and unlock full GTO review.`,
          `${streetLabel} · Банк ${potText}. Откройте карты оппонента ниже, чтобы завершить раздачу и открыть разбор GTO.`,
          `${streetLabel} · קופה ${potText}. חשוף את קלפי היריב למטה כדי לסגור את היד ולפתוח ניתוח GTO.`,
        ),
        bullets: [
          ...baseBullets,
          {
            label: loc('Showdown tip', 'Совет по шоудауну', 'טיפ לשואודאון'),
            detail: loc(
              'Tap each Reveal button to pick both hole cards, then save straight to Review.',
              'Нажмите кнопку вскрытия, выберите обе карты и сохраните раздачу в разбор.',
              'לחץ על חשיפה, בחר שני קלפים ואז שמור ישירות לניתוח.',
            ),
          },
        ],
      };
    }

    if (state.phase === 'chance') {
      return {
        mood: 'speaking',
        accent: 'brass',
        message: loc(
          `Pot ${potText}${sprText !== null ? ` · SPR ${sprText}` : ''}. Pick ${neededBoardCount} card${neededBoardCount === 1 ? '' : 's'} on the grid below (or tap Random) to advance the script.`,
          `Банк ${potText}${sprText !== null ? ` · SPR ${sprText}` : ''}. Выберите ${neededBoardCount} карт(у) на сетке ниже, чтобы продолжить запись.`,
          `קופה ${potText}${sprText !== null ? ` · SPR ${sprText}` : ''}. בחר ${neededBoardCount} קלפים ברשת למטה כדי להמשיך בתמליל.`,
        ),
        bullets: [
          ...baseBullets,
          {
            label: loc('Fast runout', 'Быстрый ранаут', 'לוח מהיר'),
            detail: loc(
              'Tap cards on the grid or enter "/ Qh7c2h" in Fast Shorthand to deal streets inline.',
              'Выбирайте карты кликом или вводите «/ Qh7c2h» в быстром шортхенде.',
              'בחר קלפים ברשת או הקלד "/ Qh7c2h" בקיצור המהיר.',
            ),
          },
        ],
      };
    }

    if (actionCount === 0) {
      const actorPos = currentActor?.position ?? heroPositionLabel;
      return {
        mood: 'speaking',
        accent: 'brass',
        message: loc(
          `${potSprSummary}. Log ${actorPos}'s opening move below or type Fast Shorthand like "f f r2.5 c".`,
          `${potSprSummaryRu}. Запишите ход ${actorPos} ниже или введите быстрый шортхенд вроде «f f r2.5 c».`,
          `${potSprSummaryHe}. תעד את המהלך של ${actorPos} למטה או הקלד קיצור מהיר כמו "f f r2.5 c".`,
        ),
        bullets: [
          ...baseBullets,
          {
            label: loc('Fast logging', 'Быстрая запись', 'תיעוד מהיר'),
            detail: loc(
              'Use "Everyone else folds to you" to skip folds, or paste a full hand in Typed mode.',
              'Пропускайте фолды одной кнопкой или вставьте готовую историю в режиме шортхенда.',
              'דלג על פולדים בלחיצה אחת או הדבק היסטוריית יד במצב קיצור.',
            ),
          },
        ],
      };
    }

    if (currentActor?.playerId === 'hero') {
      return {
        mood: 'speaking',
        accent: 'emerald',
        message: loc(
          `${potSprSummary}. Hero (${currentActor.position}) to act. Log your move or tag your reasoning in Notes.`,
          `${potSprSummaryRu}. Ход Hero (${currentActor.position}). Запишите решение или добавьте заметку.`,
          `${potSprSummaryHe}. תור Hero (${currentActor.position}). תעד את ההחלטה או הוסף הערת חשיבה.`,
        ),
        bullets: [
          ...baseBullets,
          {
            label: loc('Decision audit', 'Аудит решения', 'בקרת החלטה'),
            detail: loc(
              'Writing down your thinking before the solver check makes leaks easier to spot in Review.',
              'Заметка о ходе мыслей до проверки солвером помогает быстрее находить лики в разборе.',
              'תיעוד המחשבה לפני בדיקת הסולבר עוזר לזהות דליפות מהר יותר בסקירה.',
            ),
          },
        ],
      };
    }

    const nextPos = currentActor?.position ?? heroPositionLabel;
    return {
      mood: 'thinking',
      accent: 'brass',
      message: loc(
        `${potSprSummary}. Next up: ${nextPos}. Tap their action below or enter Fast Shorthand to speed ahead.`,
        `${potSprSummaryRu}. Далее ходит ${nextPos}. Выберите действие или введите шортхенд.`,
        `${potSprSummaryHe}. הבא בתור: ${nextPos}. לחץ על הפעולה או הקלד קיצור מהיר.`,
      ),
      bullets: [
        ...baseBullets,
        {
          label: loc('Speed tip', 'Совет по скорости', 'טיפ למהירות'),
          detail: loc(
            'Enable Quick-tap villains to confirm opponent folds, checks, and calls in one click.',
            'Включите быстрый клик оппонентов, чтобы записывать их фолды, чеки и коллы в одно нажатие.',
            'הפעל לחיצה מהירה ליריבים כדי לאשר פולד, צ׳ק וקול בלחיצה אחת.',
          ),
        },
      ],
    };
  })();

  return { loggerCoach, potText, sprText, actionCount };
}
