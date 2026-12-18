import { useState } from 'preact/hooks';
import { appearanceSignal, langSignal } from '../../../domain/appearance';
import {
  realizeExplanationCard,
  type DecisionFacts,
  type NarrativeDepth,
  type NarrativeVoice,
} from '../../../engine-api';
import { loc } from '../../../i18n';
import { Chip } from '../chip/Chip';
import styles from './ExplanationCard.module.css';

export interface ExplanationCardProps {
  readonly facts: DecisionFacts;
  readonly defaultDepth?: NarrativeDepth;
}

/**
 * 3-Layer Explanation Card (Idea #6 + NL-F3/F4):
 * Layer 1: Direct rule / verdict (gated by Claim Gate)
 * Layer 2: Why (equity, pot odds, range/nut driver)
 * Layer 3: Concrete blocker / combo example (expandable)
 * Automatically honors Settings -> Teacher voice (Blunt/Gentle) and active locale (EN/RU/HE).
 */
export function ExplanationCard({ facts, defaultDepth = 'standard' }: ExplanationCardProps) {
  const [expanded, setExpanded] = useState(defaultDepth === 'deep');
  const locale = langSignal.value;
  const voice: NarrativeVoice =
    appearanceSignal.value.teacherVoice === 'gentle' ? 'gentle' : 'blunt';
  const depth: NarrativeDepth = expanded ? 'deep' : defaultDepth;

  const model = realizeExplanationCard(facts, { locale, voice, depth });
  const tierLabel =
    model.tier === 'exact'
      ? loc('Exact', 'Точно', 'מדויק')
      : model.tier === 'verified'
        ? loc('Verified', 'Проверено', 'מאומת')
        : model.tier === 'estimated'
          ? loc('Estimated', 'Оценка', 'הערכה')
          : loc('Unavailable', 'Недоступно', 'לא זמין');

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <Chip>{tierLabel}</Chip>
        <Chip>
          {voice === 'gentle'
            ? loc('Gentle coach', 'Мягкий тон', 'מאמן עדין')
            : loc('Blunt coach', 'Прямой тон', 'מאמן ישיר')}
        </Chip>
      </div>
      <p className={styles.rule}>{model.layer1Rule}</p>
      {model.layer2Why && <p className={styles.why}>{model.layer2Why}</p>}
      {model.layer3Example && <p className={styles.example}>{model.layer3Example}</p>}
      {!expanded && facts.blockerExample && (
        <button
          type="button"
          className={styles.toggleBtn}
          onClick={() => setExpanded(true)}
        >
          {loc('Show blocker example', 'Показать пример блокеров', 'הצג דוגמת בלוקרים')}
        </button>
      )}
    </div>
  );
}
