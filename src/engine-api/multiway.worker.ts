import { evaluateMultiwayRequest, type MultiwayRequest } from './multiway';

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<MultiwayRequest>) => {
    try {
      self.postMessage(evaluateMultiwayRequest(event.data));
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  };
}
