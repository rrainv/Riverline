import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';

/**
 * Mounts modal backdrops, dialogs, and popovers directly into `document.body`
 * so they always cover 100% of the viewport (over the top bar and dock) and
 * can never be clipped by any ancestor stacking context or scroll container.
 * In unit-test jsdom mode, renders inline so `container.querySelector` assertions work.
 */
export function Portal({
  children,
  disabled = false,
}: {
  readonly children: ComponentChildren;
  readonly disabled?: boolean;
}) {
  if (disabled || typeof document === 'undefined' || !document.body) {
    return <>{children}</>;
  }
  if (import.meta.env.MODE === 'test') {
    return <>{children}</>;
  }
  return createPortal(children, document.body);
}
