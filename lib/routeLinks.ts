type RiderDelivery = {
  route_coords?: { lat: number; lng: number } | null;
  gmap_link?: string | null;
  location?: string | null;
  pincode?: string | null;
  route_stop_number?: number | null;
};

function extractStopLocation(d: RiderDelivery): string {
  if (d.route_coords) {
    return `${d.route_coords.lat.toFixed(6)},${d.route_coords.lng.toFixed(6)}`;
  }
  if (d.gmap_link) {
    const coordMatch = d.gmap_link.match(/(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    if (coordMatch) return `${coordMatch[1]},${coordMatch[2]}`;
  }
  return [d.location, d.pincode, 'Chennai'].filter(Boolean).join(', ');
}

export function buildMultiStopRouteUrls(stops: RiderDelivery[]): Array<{ label: string; url: string }> {
  if (stops.length === 0) return [];
  const seenKeys = new Set<string>();
  const uniquePoints: Array<{ number: number; point: string; fallbackLink?: string | null }> = [];
  for (const s of stops) {
    const pt = extractStopLocation(s);
    if (!pt) continue;
    const key = s.route_coords
      ? `${s.route_coords.lat.toFixed(4)},${s.route_coords.lng.toFixed(4)}`
      : pt.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniquePoints.push({ number: s.route_stop_number ?? stops.indexOf(s) + 1, point: pt, fallbackLink: s.gmap_link });
  }
  if (uniquePoints.length === 0) return [];
  const batches: Array<{ label: string; url: string }> = [];
  // Mobile Maps URLs allow three waypoints plus a destination.
  for (let start = 0; start < uniquePoints.length; start += 4) {
    const chunk = uniquePoints.slice(start, start + 4);
    const dest = chunk[chunk.length - 1].point;
    const waypoints = chunk.slice(0, -1).map((c) => c.point).join('|');
    const url = chunk.length === 1
      ? (chunk[0].fallbackLink || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dest)}`)
      : `https://www.google.com/maps/dir/?api=1&waypoints=${encodeURIComponent(waypoints)}&destination=${encodeURIComponent(dest)}&travelmode=two-wheeler`;
    const numbers = chunk.map(stop => stop.number);
    const contiguous = numbers.every((n, i) => n === numbers[0] + i);
    const range = contiguous && numbers.length > 1
      ? `${numbers[0]}–${numbers[numbers.length - 1]}`
      : numbers.join(', ');
    batches.push({ label: `🗺️ Route ${numbers.length === 1 ? 'Stop' : 'Stops'} ${range}`, url });
  }
  return batches;
}
