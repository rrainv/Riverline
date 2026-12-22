/**
 * Repeated presses of a save button must not make copies. The same content saved again returns the
 * record already written, for as long as that record still exists; changed content writes a new one.
 */
export function createSaveOnce<T>() {
  let lastKey = '';
  let last: Promise<T> | null = null;
  return (key: string, write: () => Promise<T>, exists: (saved: T) => Promise<boolean>): Promise<T> => {
    const previous = key === lastKey ? last : null;
    const next = previous
      ? previous.then(async (saved) => ((await exists(saved)) ? saved : write()), write)
      : write();
    lastKey = key;
    last = next;
    return next;
  };
}
