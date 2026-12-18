import { useEffect, useRef, useState } from 'preact/hooks';
import { motionIsInstant } from '../state';

/**
 * Smooth, interruptible requestAnimationFrame number tween (cubic-out).
 * - Immediately snaps when reduced/instant motion is active or in non-browser/jsdom environments.
 * - Never delays data or user interaction; new targets retarget smoothly from the current visual value.
 */
export function useTweenedNumber(
  target: number,
  options: { readonly durationMs?: number; readonly precision?: number } = {},
): number {
  const durationMs = options.durationMs ?? 240;
  const precision = options.precision ?? 1;
  const [display, setDisplay] = useState<number>(target);
  const currentRef = useRef<number>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const isJsdom =
      typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
    if (
      !Number.isFinite(target) ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function' ||
      isJsdom ||
      motionIsInstant() ||
      Math.abs(target - currentRef.current) < Math.pow(10, -(precision + 1))
    ) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const from = currentRef.current;
    const delta = target - from;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Cubic-out easing for crisp deceleration
      const eased = 1 - Math.pow(1 - t, 3);
      const next = t >= 1 ? target : from + delta * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [target, durationMs, precision]);

  return display;
}
