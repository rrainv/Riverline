import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import { loc, t, tNodes } from '../../../i18n';
import { cx } from '../state';
import styles from './Chip.module.css';

export const TIERS = ['exact', 'verified', 'estimated', 'unavailable'] as const;
export type Tier = (typeof TIERS)[number];

interface ChipProps {
  children: ComponentChildren;
  /** Inline notation (cards, amounts) is passed already wrapped in <PokerNotation>. */
  title?: string;
}

/** A static pill: a label, never a control (controls are ChipButton). */
export function Chip({ children, title }: ChipProps) {
  return (
    <span className={styles.chip} title={title}>
      {children}
    </span>
  );
}

export interface TierBadgeProps {
  tier: Tier;
  /** Qualifier after the tier, for example "all 990 runouts" or "price only". */
  detail?: ComponentChildren;
  /** Source before the tier, for example "Baseline". */
  source?: ComponentChildren;
}

function getTierExplanation(tier: Tier): string {
  switch (tier) {
    case 'exact':
      return loc(
        'Exact exhaustive calculation — zero approximation error.',
        'Точный полный расчёт — нулевая погрешность.',
        'חישוב מדויק ומלא — ללא שגיאת קירוב.',
      );
    case 'verified':
      return loc(
        'Verified solver baseline checked against reference equilibria.',
        'Проверенная база солвера, сверенная с эталонным равновесием.',
        'בסיס פותר מאומת שנבדק מול שיווי משקל ייחוס.',
      );
    case 'estimated':
      return loc(
        'Iterative solver estimate — precision and method shown above.',
        'Итеративная оценка солвера — точность и метод указаны выше.',
        'אומדן איטרטיבי של הפותר — הדיוק והשיטה מוצגים למעלה.',
      );
    case 'unavailable':
      return loc(
        'Calculation unavailable for the current spot setup.',
        'Расчёт недоступен для текущей настройки спота.',
        'החישוב אינו זמין להגדרת המצב הנוכחית.',
      );
  }
}

/**
 * The tier badge. Neutral colours only: accent never reads as "correct".
 * Panels place it (once, inline-end of the header); rooms do not place it freely.
 * Hovering or focusing a qualified badge reveals a glass tooltip explaining source & confidence.
 */
export function TierBadge({ tier, detail, source }: TierBadgeProps) {
  const tooltipId = useId();
  const tierWord = t(`tier.${tier}`);
  let content: ComponentChildren = tierWord;
  if (detail !== undefined && source !== undefined) {
    content = tNodes('tier.withSourceAndDetail', { source, tier: tierWord, detail });
  } else if (detail !== undefined) {
    content = tNodes('tier.withDetail', { tier: tierWord, detail });
  } else if (source !== undefined) {
    content = tNodes('tier.withSource', { source, tier: tierWord });
  }

  const hasTooltip = detail !== undefined || source !== undefined;
  if (!hasTooltip) {
    return (
      <span className={cx(styles.chip, styles.tier, styles[`tier_${tier}`])} data-tier={tier}>
        {content}
      </span>
    );
  }

  return (
    <span className={styles.tierWrap}>
      <span
        className={cx(styles.chip, styles.tier, styles[`tier_${tier}`], styles.tierInteractive)}
        data-tier={tier}
        tabIndex={0}
        aria-describedby={tooltipId}
      >
        {content}
      </span>
      <span
        id={tooltipId}
        role="tooltip"
        className={cx(styles.tierTooltip, styles[`tierTooltip_${tier}`])}
      >
        <span className={styles.tierTooltipHeader}>
          <span className={styles.tierTooltipPip} aria-hidden="true" />
          <span className={styles.tierTooltipTitle}>{content}</span>
        </span>
        <span className={styles.tierTooltipDesc}>{getTierExplanation(tier)}</span>
      </span>
    </span>
  );
}

/** A keyboard key, always left-to-right. */
export function Kbd({ children }: { children: ComponentChildren }) {
  return (
    <kbd dir="ltr" className={styles.kbd}>
      {children}
    </kbd>
  );
}
