import { useState } from 'preact/hooks';
import { appearanceSignal, langSignal } from '../../../domain/appearance';
import {
  bidiLtr,
  realizeExplanationCard,
  type DecisionFacts,
  type NarrativeVoice,
} from '../../../engine-api';
import { loc } from '../../../i18n';
import { ChipButton } from '../choice/Choice';
import styles from './AskTeacherMenu.module.css';

export type AskTeacherQuestionId = 'why' | 'station' | 'nit' | 'shorter';

export interface AskTeacherMenuProps {
  readonly facts: DecisionFacts;
}

/**
 * NL §3.2 #4: "Ask the Teacher" fixed follow-up question menu.
 * Every answer is deterministically generated from typed facts (zero LLM, EN/RU/HE, bidi-safe).
 */
export function AskTeacherMenu({ facts }: AskTeacherMenuProps) {
  const [selected, setSelected] = useState<AskTeacherQuestionId | null>(null);
  const locale = langSignal.value;
  const voice: NarrativeVoice =
    appearanceSignal.value.teacherVoice === 'gentle' ? 'gentle' : 'blunt';

  const questions: readonly {
    readonly id: AskTeacherQuestionId;
    readonly label: string;
  }[] = [
    {
      id: 'why',
      label: loc('Why this action?', 'Почему это действие?', 'למה הפעולה הזו?'),
    },
    {
      id: 'station',
      label: loc('Vs calling station?', 'Против коллера?', 'מול קולינג סטיישן?'),
    },
    {
      id: 'nit',
      label: loc('Vs tight player?', 'Против нита?', 'מול שחקן הדוק?'),
    },
    {
      id: 'shorter',
      label: loc('At shorter SPR?', 'При меньшем SPR?', 'ב-SPR נמוך יותר?'),
    },
  ];

  const answerText = (() => {
    if (!selected) return null;
    const hand = bidiLtr(facts.heroHand);
    const pot = bidiLtr(`${facts.potBb.toFixed(1)} bb`);

    if (selected === 'why') {
      const card = realizeExplanationCard(facts, { locale, voice, depth: 'deep' });
      return [card.layer1Rule, card.layer2Why, card.layer3Example].filter(Boolean).join(' ');
    }
    if (selected === 'station') {
      return loc(
        `Against a calling station in a ${pot} pot, cut pure bluffs with ${hand} and expand thin value bets because fold equity drops sharply.`,
        `Против коллера в банке ${pot} сократите чистые блефы с ${hand} и расширьте тонкий велью-бет: фолд-эквити резко падает.`,
        `מול קולינג סטיישן בקופה של ${pot}, צמצם בלופים נקיים עם ${hand} והרחב הימורי ערך דקים כי הפולד-אקוויטי יורד בחדות.`,
      );
    }
    if (selected === 'nit') {
      return loc(
        `Against a tight player who over-folds, ${hand} gains extra fold equity as a bluff, while marginal bluff-catchers should fold more often when facing big pressure.`,
        `Против нита с избыточными фолдами рука ${hand} получает дополнительное фолд-эквити в блефе, а пограничные блеф-кетчеры чаще уходят в фолд против крупного давления.`,
        `מול שחקן הדוק שמקפל יותר מדי, ${hand} מרוויחה פולד-אקוויטי נוסף כבלוף, בעוד בלוף-קאצ׳רים גבוליים מקפלים יותר מול לחץ כבד.`,
      );
    }
    const sprNote = facts.spr !== undefined ? bidiLtr(`SPR ${facts.spr.toFixed(1)}`) : loc('short SPR', 'низком SPR', 'SPR נמוך');
    return loc(
      `At shorter ${sprNote}, top-pair and overpair hands commit faster, shrinking multi-street bluff space and favoring simpler bet-or-jam lines.`,
      `При более низком ${sprNote} топ-пары и оверпары быстрее привязываются к банку, сокращая пространство для блефов и упрощая линии до бета или олл-ина.`,
      `ב-${sprNote} נמוך יותר, זוג עליון וזוגות גבוהים מתחייבים מהר יותר לקופה, מה שמצמצם מקום לבלופים ומעדיף קווי הימור או אול-אין פשוטים.`,
    );
  })();

  return (
    <div className={styles.wrap}>
      <div className={styles.chips}>
        {questions.map((q) => (
          <ChipButton
            key={q.id}
            selected={selected === q.id}
            onToggle={() => setSelected(selected === q.id ? null : q.id)}
          >
            {q.label}
          </ChipButton>
        ))}
      </div>
      {answerText && <p className={styles.answer}>{answerText}</p>}
    </div>
  );
}
