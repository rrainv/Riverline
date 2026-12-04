import type { QuantizedFlopSubsetBundle } from '../../engine-api';

const PACK_URL = '/assets/packs/canonical-12-flops-v1.json';
let cachedBundle: QuantizedFlopSubsetBundle | null = null;
let inFlight: Promise<QuantizedFlopSubsetBundle | null> | null = null;

export function resetFlopPackCache(): void {
  cachedBundle = null;
  inFlight = null;
}

export async function loadCanonicalFlopSubsetPack(
  fetcher: typeof fetch = fetch,
): Promise<QuantizedFlopSubsetBundle | null> {
  if (cachedBundle) return cachedBundle;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const resp = await fetcher(PACK_URL);
      if (!resp.ok) return null;
      const data = (await resp.json()) as Partial<QuantizedFlopSubsetBundle>;
      if (data.schemaVersion !== 1 || !Array.isArray(data.geometries)) return null;
      cachedBundle = data as QuantizedFlopSubsetBundle;
      return cachedBundle;
    } catch {
      return null;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}
