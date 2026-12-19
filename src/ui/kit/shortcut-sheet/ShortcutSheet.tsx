import { useRef } from 'preact/hooks';
import { shortcutsSignal } from '../../../domain/appearance';
import type { RouteId } from '../../../domain/shellState';
import { loc, t } from '../../../i18n';
import { Kbd } from '../chip/Chip';
import { trapFocusKeyDown, useEscapeLayer, useModalFocus } from '../overlay/Overlay';
import { Portal } from '../overlay/Portal';
import { cx } from '../state';
import styles from './ShortcutSheet.module.css';

export interface ShortcutSheetProps {
  open: boolean;
  activeRoute: RouteId;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}

interface ShortcutItem {
  readonly id: string;
  readonly keys: string;
  readonly label: string;
  readonly highlight?: boolean;
  readonly roomTag?: string;
}

function getRouteLabel(route: RouteId): string {
  switch (route) {
    case 'home':
      return loc('Home', 'Главная', 'בית');
    case 'training':
      return loc('Play & Drills', 'Игра и тренировка', 'משחק ותרגול');
    case 'strategy':
      return loc('Solver', 'Солвер', 'פותר');
    case 'equity':
      return loc('Equity', 'Эквити', 'אקוויטי');
    case 'review':
      return loc('Review', 'Разбор', 'סקירה');
    case 'hand':
      return loc('Record a hand', 'Запись раздачи', 'תיעוד יד');
    case 'nights':
      return loc('Nights', 'Вечера', 'ערבי פוקר');
    case 'learn':
      return loc('Learn', 'Обучение', 'למידה');
    case 'settings':
      return loc('Settings', 'Параметры', 'הגדרות');
    case 'kit':
      return loc('UI Kit', 'Компоненты', 'ערכת ממשק');
  }
}

/**
 * Glass keyboard shortcut cheat-sheet modal opened via `?` and closed via `Escape` or `?`.
 * Highlights bindings relevant to the currently active room alongside global navigation keys.
 */
export function ShortcutSheet({ open, activeRoute, returnFocusTo, onClose }: ShortcutSheetProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEscapeLayer(open, onClose);
  useModalFocus(open, dialogRef, closeBtnRef, returnFocusTo);

  if (!open) return null;

  const shortcuts = shortcutsSignal.value;
  const isSolverRoute = activeRoute === 'strategy' || activeRoute === 'equity';
  const isPlayRoute = activeRoute === 'training';
  const isReviewRoute = activeRoute === 'review' || activeRoute === 'hand';

  const globalItems: ShortcutItem[] = [
    {
      id: 'palette',
      keys: shortcuts.palette,
      label: loc('Search / Jump to room', 'Поиск и переход по комнатам', 'חיפוש / מעבר לחדר'),
    },
    {
      id: 'focus',
      keys: shortcuts.focus,
      label: loc('Toggle focus mode', 'Переключить режим фокуса', 'החלף מצב מיקוד'),
    },
    {
      id: 'inlineEquity',
      keys: shortcuts.inlineEquity,
      label: loc('Inline equity overlay', 'Встроенное эквити', 'שכבת אקוויטי מוטמעת'),
      highlight: activeRoute === 'equity',
    },
    {
      id: 'settings',
      keys: shortcuts.settings,
      label: loc('Open Settings', 'Открыть параметры', 'פתח הגדרות'),
      highlight: activeRoute === 'settings',
    },
    {
      id: 'roomJump',
      keys: '1-6',
      label: loc(
        'Jump to room (outside Play)',
        'Переход по комнатам (вне Игры)',
        'מעבר בין חדרים (מחוץ למשחק)',
      ),
    },
    {
      id: 'smartPaste',
      keys: 'Ctrl+V',
      label: loc(
        'Smart paste hand or spot',
        'Умная вставка раздачи или спота',
        'הדבקה חכמה של יד או ספוט',
      ),
    },
    {
      id: 'help',
      keys: '?',
      label: loc('Toggle this shortcut sheet', 'Показать / скрыть эту справку', 'הצג / הסתר חלון קיצורים זה'),
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: loc('Close modal or exit focus', 'Закрыть окно или выйти из фокуса', 'סגור חלון או צא ממיקוד'),
    },
  ];

  const roomItems: ShortcutItem[] = [
    {
      id: 'solve',
      keys: 'Space',
      label: loc('Solve spot in Solver', 'Решить спот в Солвере', 'פתור מצב בפותר'),
      highlight: isSolverRoute,
      roomTag: loc('Solver', 'Солвер', 'פותר'),
    },
    {
      id: 'playActions',
      keys: '1-4',
      label: loc(
        'Table actions in Play',
        'Действия за столом в Игре',
        'פעולות שולחן במשחק',
      ),
      highlight: isPlayRoute,
      roomTag: loc('Play', 'Игра', 'משחק'),
    },
    {
      id: 'playQuick',
      keys: `${shortcuts.fold} / ${shortcuts.call} / ${shortcuts.raise}`,
      label: loc(
        'Fold / Call / Raise in Play',
        'Фолд / Колл / Рейз в Игре',
        'קיפול / השוואה / העלאה במשחק',
      ),
      highlight: isPlayRoute,
      roomTag: loc('Play', 'Игра', 'משחק'),
    },
    {
      id: 'reviewStep',
      keys: 'J / K · ← / →',
      label: loc(
        'Step street or action in Review (RTL-aware arrows)',
        'Шаг по стритам и действиям в Разборе (стрелки с учётом RTL)',
        'מעבר בין רחובות ופעולות בסקירה (חיצים מותאמי RTL)',
      ),
      highlight: isReviewRoute,
      roomTag: loc('Review', 'Разбор', 'סקירה'),
    },
  ];

  const title = loc('Keyboard shortcuts', 'Горячие клавиши', 'קיצורי מקלדת');

  return (
    <Portal>
      <div
        className={styles.backdrop}
        onClick={onClose}
        onKeyDown={(e) => trapFocusKeyDown(e, dialogRef.current)}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={styles.dialog}
          onClick={(e) => e.stopPropagation()}
        >
        <div className={styles.header}>
          <div className={styles.headerTitleGroup}>
            <h2 className={styles.title}>{title}</h2>
            <span className={styles.roomPill}>{getRouteLabel(activeRoute)}</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t('kit.overlay.close')}
          >
            ×
          </button>
        </div>

        <div className={styles.sections}>
          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>
              {loc('Global navigation', 'Глобальная навигация', 'ניווט גלובלי')}
            </h3>
            <div className={styles.list}>
              {globalItems.map((item) => (
                <div
                  key={item.id}
                  className={cx(styles.row, item.highlight && styles.rowHighlight)}
                >
                  <span className={styles.label}>{item.label}</span>
                  <Kbd>{item.keys}</Kbd>
                </div>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>
              {loc('Room actions', 'Действия в комнатах', 'פעולות בחדרים')}
            </h3>
            <div className={styles.list}>
              {roomItems.map((item) => (
                <div
                  key={item.id}
                  className={cx(styles.row, item.highlight && styles.rowHighlight)}
                >
                  <span className={styles.labelGroup}>
                    <span className={styles.label}>{item.label}</span>
                    {item.roomTag && (
                      <span
                        className={cx(
                          styles.roomTag,
                          item.highlight && styles.roomTagActive,
                        )}
                      >
                        {item.roomTag}
                      </span>
                    )}
                  </span>
                  <Kbd>{item.keys}</Kbd>
                </div>
              ))}
            </div>
          </section>
        </div>

        <p className={styles.footer}>
          {loc(
            'Press ? or Esc to close · Customize bindings in Settings',
            'Нажмите ? или Esc чтобы закрыть · Настройка клавиш в Параметрах',
            'לחץ ? או Esc לסגירה · ניתן להתאים קיצורים בהגדרות',
          )}
        </p>
      </div>
    </div>
    </Portal>
  );
}
