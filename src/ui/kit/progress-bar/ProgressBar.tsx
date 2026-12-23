import styles from './ProgressBar.module.css';

interface ProgressBarProps {
  /** Share done, 0 to 1. Null while it is not known yet. */
  readonly fraction: number | null;
  readonly label: string;
}

/** A thin bar for work with a known length. Grows from the reading direction's start. */
export function ProgressBar({ fraction, label }: ProgressBarProps) {
  const share = fraction === null ? 0 : Math.min(1, Math.max(0, fraction));
  return (
    <div
      class={styles.track}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(fraction === null ? {} : { 'aria-valuenow': Math.round(share * 100) })}
    >
      <div class={styles.fill} style={{ transform: `scaleX(${share})` }} />
    </div>
  );
}
