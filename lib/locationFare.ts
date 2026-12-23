export function findLocationFare<T extends { location: string; pincode?: string | null }>(fares: T[], area: string, pincode: string): T | null {
  const name = area.trim().toLowerCase();
  const pin = pincode.trim();
  const byName = name ? fares.filter(f => f.location.trim().toLowerCase() === name) : [];
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) return null;
  const byPin = /^\d{6}$/.test(pin) ? fares.filter(f => f.pincode === pin) : [];
  return byPin.length === 1 ? byPin[0] : null;
}
