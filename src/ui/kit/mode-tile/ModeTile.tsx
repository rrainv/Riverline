import type { ComponentChildren, TargetedPointerEvent } from 'preact';
import { cx } from '../state';
import styles from './ModeTile.module.css';

/** Lets the hover light follow the pointer. */
function track(event: TargetedPointerEvent<HTMLDivElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--mx', `${event.clientX - box.left}px`);
  event.currentTarget.style.setProperty('--my', `${event.clientY - box.top}px`);
}

/**
 * A way into a mode: icon, name, one line, and a small picture of what is inside.
 * The tile is one button; controls passed as children sit under it, never inside it.
 */
export function ModeTile({
  icon,
  title,
  sub,
  onOpen,
  visual,
  art,
  children,
  className,
}: {
  readonly icon: ComponentChildren;
  readonly title: string;
  readonly sub: string;
  readonly onOpen: () => void;
  readonly visual?: ComponentChildren;
  readonly art?: ComponentChildren;
  readonly children?: ComponentChildren;
  readonly className?: string;
}) {
  return (
    <div className={cx(styles.tile, className)} onPointerMove={track}>
      {art}
      <button type="button" className={styles.hit} onClick={onOpen}>
        <span className={styles.top}>
          <span className={styles.icon} aria-hidden="true">
            {icon}
          </span>
          {visual && (
            <span className={styles.visual} aria-hidden="true">
              {visual}
            </span>
          )}
        </span>
        <span className={styles.title}>{title}</span>
        <span className={styles.sub}>{sub}</span>
        <span className={styles.arrow} aria-hidden="true">
          ›
        </span>
      </button>
      {children && <div className={styles.controls}>{children}</div>}
    </div>
  );
}
