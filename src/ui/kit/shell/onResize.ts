/**
 * Calls back when the window or any of the elements changes size. A late web font widens labels
 * without a window resize, so a highlight measured once would be left behind.
 */
export function onResize(elements: Iterable<Element | null | undefined>, callback: () => void): () => void {
  window.addEventListener('resize', callback);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(callback) : null;
  for (const element of elements) if (element) observer?.observe(element);
  return () => {
    window.removeEventListener('resize', callback);
    observer?.disconnect();
  };
}
