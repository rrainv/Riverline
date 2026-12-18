/**
 * Runs a route update cleanly without trapping position:fixed modals or flashing above the dock.
 * Room entrance choreography is handled via CSS keyframes on `.main`.
 */
export function runViewTransition(update: () => void): void {
  update();
}
