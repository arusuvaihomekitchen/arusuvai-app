type RiderDelivery = {
  route_coords?: { lat: number; lng: number } | null;
  route_stop_number?: number | null;
};

export function buildMultiStopRouteUrls(stops: RiderDelivery[]): Array<{ label: string; url: string }> {
  if (stops.length === 0) return [];
  const seenKeys = new Set<string>();
  const uniquePoints: Array<{ number: number; point: string }> = [];
  for (const stop of stops) {
    // Use the same pins and stop numbers as the optimizer, even for one stop.
    if (!stop.route_coords || !stop.route_stop_number) continue;
    const { lat, lng } = stop.route_coords;
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniquePoints.push({ number: stop.route_stop_number, point: `${lat.toFixed(6)},${lng.toFixed(6)}` });
  }
  if (uniquePoints.length === 0) return [];
  const batches: Array<{ label: string; url: string }> = [];
  // Mobile Maps URLs allow three waypoints plus a destination.
  for (let start = 0; start < uniquePoints.length; start += 4) {
    const chunk = uniquePoints.slice(start, start + 4);
    const dest = chunk[chunk.length - 1].point;
    const waypoints = chunk.slice(0, -1).map((c) => c.point).join('|');
    const url = chunk.length === 1
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dest)}`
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
