import { useState } from 'preact/hooks';
import { appearanceSignal, langSignal } from '../../../domain/appearance';
import {
  realizeExplanationCard,
  type DecisionFacts,
  type NarrativeVoice,
} from '../../../engine-api';
import { loc } from '../../../i18n';
import { ChipButton } from '../choice/Choice';
import styles from './AskTeacherMenu.module.css';

export interface AskTeacherMenuProps {
  readonly facts: DecisionFacts;
}

/**
 * NL §3.2 #4: the "Ask the Teacher" question under a decision. The answer is generated from typed facts
 * (zero LLM, EN/RU/HE, bidi-safe). Follow-up questions about other opponents or stack depths return only
 * when something is actually computed for them.
 */
export function AskTeacherMenu({ facts }: AskTeacherMenuProps) {
  const [open, setOpen] = useState(false);
  const locale = langSignal.value;
  const voice: NarrativeVoice =
    appearanceSignal.value.teacherVoice === 'gentle' ? 'gentle' : 'blunt';

  const answerText = (() => {
    if (!open) return null;
    const card = realizeExplanationCard(facts, { locale, voice, depth: 'deep' });
    return [card.layer1Rule, card.layer2Why, card.layer3Example].filter(Boolean).join(' ');
  })();

  return (
    <div className={styles.wrap}>
      <div className={styles.chips}>
        <ChipButton selected={open} onToggle={() => setOpen(!open)}>
          {loc('Why this action?', 'Почему это действие?', 'למה הפעולה הזו?')}
        </ChipButton>
      </div>
      {answerText && <p className={styles.answer}>{answerText}</p>}
    </div>
  );
}
