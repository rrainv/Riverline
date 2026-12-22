/**
 * Multiway decisions against described opponents: the engine's sampled EV, run in its own worker so a
 * two-second sample never blocks the screen. Every number is an estimate under the stated opponent types.
 */
import { evaluateIsoDecision, type IsoDecisionInput, type IsoDecisionResult } from '../../engine/multiway/preflop-iso';
import { evaluateMultiwayDecision, type MultiwayDecisionInput, type MultiwayDecisionResult } from '../../engine/multiway/sampled-ev';

export { multiwayFromState, preflopLinesOf, type MultiwayUnsupportedReason } from '../../engine/multiway/from-state';
export { OPPONENT_PRESETS, type OpponentProfile, type PreflopLine } from '../../engine/multiway/opponents';
export type { IsoDecisionInput, IsoDecisionResult, MultiwayDecisionInput, MultiwayDecisionResult };

export type MultiwayRequest =
  | { readonly kind: 'postflop'; readonly input: MultiwayDecisionInput }
  | { readonly kind: 'preflop'; readonly input: IsoDecisionInput };

export type MultiwayResponse =
  | { readonly kind: 'postflop'; readonly result: MultiwayDecisionResult }
  | { readonly kind: 'preflop'; readonly result: IsoDecisionResult };

export function evaluateMultiwayRequest(request: MultiwayRequest): MultiwayResponse {
  return request.kind === 'postflop'
    ? { kind: 'postflop', result: evaluateMultiwayDecision(request.input) }
    : { kind: 'preflop', result: evaluateIsoDecision(request.input) };
}

/** One worker per request, ended after its answer. Runs inline where there are no workers (tests). */
export function runMultiway(request: MultiwayRequest): Promise<MultiwayResponse> {
  if (typeof Worker === 'undefined') {
    return new Promise((resolve) => resolve(evaluateMultiwayRequest(request)));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./multiway.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<MultiwayResponse | { readonly error: string }>) => {
      worker.terminate();
      if ('error' in event.data) reject(new Error(event.data.error));
      else resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Multiway worker error'));
    };
    worker.postMessage(request);
  });
}
export { classesForLine } from '../../engine/multiway/opponents';
