import { extractCoordsFromLink, expandPin } from './routeOptimizer';

export const MAP_PIN_ERROR = 'Choose a usable Google Maps pin with Pick on Map. The saved link must identify the delivery location.';

/** Store explicit coordinates, so activation never depends on a later redirect. */
export async function usableMapLink(value: unknown): Promise<string | null> {
  if (typeof value !== 'string' || !value.trim()) return null;
  const link = value.trim();
  const pin = extractCoordsFromLink(link) ?? await expandPin(link, AbortSignal.timeout(3000));
  return pin ? `https://www.google.com/maps?q=${pin.lat},${pin.lng}` : null;
}
