export type DiagnosticKind = 'error' | 'worker' | 'solver' | 'frame' | 'paste' | 'nav';

export interface DiagnosticEvent {
  readonly ts: number;
  readonly kind: DiagnosticKind;
  readonly message: string;
  readonly detail?: string;
}

const MAX_EVENTS = 200;
const ring: DiagnosticEvent[] = [];

export function recordDiagnostic(kind: DiagnosticKind, message: string, detail?: string): void {
  if (ring.length >= MAX_EVENTS) {
    ring.shift();
  }
  ring.push({
    ts: Date.now(),
    kind,
    message,
    detail,
  });
}

export function getDiagnosticEvents(): readonly DiagnosticEvent[] {
  return [...ring];
}

export function exportDiagnosticBundle(): string {
  const payload = {
    app: 'Riverline',
    exportedAt: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    viewport:
      typeof window !== 'undefined'
        ? { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }
        : null,
    events: ring.slice(-120),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Zero-overhead long-task observer (> 50 ms main-thread stalls) using standard
 * PerformanceObserver (no rAF loop, safe in headless/jsdom environments).
 */
export function startFrameStallMonitor(): () => void {
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') {
    return () => {};
  }
  try {
    const supported = PerformanceObserver.supportedEntryTypes;
    if (!Array.isArray(supported) || !supported.includes('longtask')) {
      return () => {};
    }
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > 60 && document.visibilityState === 'visible') {
          recordDiagnostic('frame', `Long task ${Math.round(entry.duration)} ms`);
        }
      }
    });
    observer.observe({ entryTypes: ['longtask'] });
    return () => observer.disconnect();
  } catch {
    return () => {};
  }
}
