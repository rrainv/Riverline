import { useState } from 'preact/hooks';
import { appearanceSignal, teacherVoiceSignal } from '../../../domain/appearance';
import { focusModeSignal } from '../../../domain/shellState';
import { loc } from '../../../i18n';
import { renderColorizedCards } from '../../../i18n/PokerNotation';
import { Button } from '../button/Button';
import { Lamp, type LampMood } from '../lamp/Lamp';
import { cx } from '../state';
import styles from './TeacherStrip.module.css';

export interface TeacherBullet {
  readonly label: string;
  readonly detail: string;
}

export interface TeacherStripProps {
  readonly mood?: LampMood;
  readonly eyebrow?: string;
  readonly message: string;
  readonly bullets?: readonly TeacherBullet[];
  readonly accent?: 'brass' | 'emerald' | 'coral';
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
  };
  /** A guided tour of this view ("Show me"); shown beside the other controls. */
  readonly showMe?: {
    readonly label: string;
    readonly onClick: () => void;
  };
  readonly compact?: boolean;
  readonly className?: string;
}

export function TeacherStrip({
  mood = 'speaking',
  eyebrow,
  message,
  bullets,
  accent = 'brass',
  action,
  showMe,
  compact = false,
  className,
}: TeacherStripProps) {
  const showLamp = appearanceSignal.value.showLamp;
  const teacherVoice = teacherVoiceSignal.value;
  const teacherDepth = appearanceSignal.value.teacherDepth;
  const inFocus = focusModeSignal.value;
  const [expanded, setExpanded] = useState(() => teacherDepth === 'deep');
  const [collapsed, setCollapsed] = useState(false);

  const hasBullets = Boolean(bullets && bullets.length > 0);
  const label = eyebrow ?? loc('Teacher', 'Наставник', 'המורה');

  const handlePointerMove = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--px', `${Math.round(e.clientX - rect.left)}px`);
    el.style.setProperty('--py', `${Math.round(e.clientY - rect.top)}px`);
  };

  if (inFocus || collapsed) {
    return (
      <div className={cx(styles.minimizedWrap, className)}>
        <button
          type="button"
          className={styles.minimizedPill}
          onClick={() => setCollapsed(false)}
          aria-label={loc('Show Teacher insight', 'Показать подсказку наставника', 'הצג תובנת מורה')}
        >
          {showLamp && <Lamp size={28} mood={mood} decorative />}
          <span className={styles.minimizedLabel}>{label}</span>
          <span className={styles.minimizedPreview}>{message}</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      data-tour="teacher"
      className={cx(
        styles.strip,
        accent === 'emerald' && styles.accentEmerald,
        accent === 'coral' && styles.accentCoral,
        compact && styles.compact,
        className,
      )}
      aria-label={label}
      data-teacher-voice={teacherVoice}
      data-teacher-depth={teacherDepth}
      onPointerMove={handlePointerMove}
    >
      <div className={styles.mainRow}>
        {showLamp && (
          <button
            type="button"
            className={styles.lampBtn}
            onClick={() => {
              if (hasBullets) setExpanded((v) => !v);
            }}
            aria-expanded={hasBullets ? expanded : undefined}
            title={
              hasBullets
                ? loc('Toggle "Why?" breakdown', 'Показать / скрыть разбор «Почему?»', 'הצג / הסתר פירוט "למה?"')
                : label
            }
          >
            <Lamp size={28} mood={mood} decorative />
          </button>
        )}

        <div className={styles.content}>
          <div className={styles.headerLine}>
            <span className={styles.eyebrow}>{label}</span>
            <div className={styles.controls}>
              {hasBullets && (
                <button
                  type="button"
                  className={cx(styles.whyBtn, expanded && styles.whyBtnOpen)}
                  aria-expanded={expanded}
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded
                    ? loc('Hide why', 'Скрыть', 'הסתר')
                    : loc('Why?', 'Почему?', 'למה?')}
                </button>
              )}
              {showMe && (
                <button type="button" className={styles.whyBtn} onClick={showMe.onClick}>
                  {showMe.label}
                </button>
              )}
              {action && (
                <Button variant="secondary" onClick={action.onClick}>
                  {action.label}
                </Button>
              )}
              <button
                type="button"
                className={styles.muteBtn}
                onClick={() => setCollapsed(true)}
                aria-label={loc('Minimize Teacher bar', 'Свернуть панель наставника', 'מזער שורת מורה')}
                title={loc('Minimize', 'Свернуть', 'מזער')}
              >
                ×
              </button>
            </div>
          </div>
          <p className={styles.message}>{renderColorizedCards(message)}</p>
        </div>
      </div>

      {hasBullets && expanded && bullets && (
        <div className={styles.breakdown} role="region" aria-label={loc('Reasoning breakdown', 'Подробный разбор', 'פירוט הנימוק')}>
          {bullets.map((b, i) => (
            <div key={i} className={styles.bulletItem}>
              <span className={styles.bulletLabel}>{b.label}</span>
              <span className={styles.bulletDetail}>{renderColorizedCards(b.detail)}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
