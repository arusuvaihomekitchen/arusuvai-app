import type { Pool } from 'pg';

export interface LatLng {
  lat: number;
  lng: number;
}

// Arusuvai Home Kitchen — MJB St, Triplicane, Chennai 600005
export const DEFAULT_KITCHEN_COORDS: LatLng = {
  lat: 13.0604285,
  lng: 80.2750704,
};

function validPin(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function extractCoordsFromLink(link?: string | null): LatLng | null {
  if (!link) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(link.trim());
    if (!/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(decoded)) {
      const url = new URL(link.trim());
      if (url.protocol !== 'https:' || !/^(?:(?:www|maps)\.)?google\.(?:com|co\.in)$/.test(url.hostname) || url.username || url.password || url.port) return null;
    }
  } catch {
    return null;
  }
  // A Google place URL may also contain @lat,lng for the camera, far from the pin.
  // Never treat a camera center, directions origin or an address as a destination.
  const explicitDestination = decoded.match(/[?&](?:destination|daddr)=(?:loc:)?(-?\d+(?:\.\d+)?),[ +]*(-?\d+(?:\.\d+)?)(?=[&#( ]|$)/i);
  if (!explicitDestination && /\/maps\/dir(?:\/|\?)/i.test(decoded)) return null;
  const match = explicitDestination
    || decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|[/?&#]|$)/)
    || decoded.match(/(?:^|[?&](?:q|query)=|\/maps\/(?:place|search)\/)(?:loc:)?(-?\d+(?:\.\d+)?),[ +]*(-?\d+(?:\.\d+)?)(?=[/?&#( ]|$)/i);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return validPin(lat, lng) ? { lat, lng } : null;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface StopCluster<T> {
  key: string;
  coords: LatLng;
  items: T[];
}

/** Group multiple deliveries at the same location (~15m) into a single stop. */
export function groupStopsByCoords<T>(
  items: Array<{ item: T; coords: LatLng | null }>
): { clusters: StopCluster<T>[]; unresolved: T[] } {
  const clusterMap = new Map<string, StopCluster<T>>();
  const unresolved: T[] = [];

  for (const entry of items) {
    if (!entry.coords) {
      unresolved.push(entry.item);
      continue;
    }
    const key = `${entry.coords.lat.toFixed(4)},${entry.coords.lng.toFixed(4)}`;
    const existing = clusterMap.get(key);
    if (existing) {
      existing.items.push(entry.item);
    } else {
      clusterMap.set(key, { key, coords: entry.coords, items: [entry.item] });
    }
  }

  return { clusters: Array.from(clusterMap.values()), unresolved };
}

/** Nearest-Neighbor + 2-Opt local refinement starting from Kitchen HQ. */
export function orderClustersHeuristic<T>(
  origin: LatLng,
  clusters: StopCluster<T>[]
): StopCluster<T>[] {
  if (clusters.length <= 1) return clusters.slice();

  const remaining = clusters.slice();
  const ordered: StopCluster<T>[] = [];
  let cursor = origin;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = haversineKm(cursor, remaining[0].coords);
    for (let i = 1; i < remaining.length; i++) {
      const dist = haversineKm(cursor, remaining[i].coords);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    ordered.push(picked);
    cursor = picked.coords;
  }

  // 2-Opt pass keeps origin fixed before index 0
  let improved = true;
  let guard = 0;
  while (improved && guard < 20) {
    improved = false;
    guard++;
    for (let i = 0; i < ordered.length - 1; i++) {
      const prev = i === 0 ? origin : ordered[i - 1].coords;
      for (let j = i + 1; j < ordered.length; j++) {
        const next = j + 1 < ordered.length ? ordered[j + 1].coords : null;
        const currentDist =
          haversineKm(prev, ordered[i].coords) +
          (next ? haversineKm(ordered[j].coords, next) : 0);
        const swappedDist =
          haversineKm(prev, ordered[j].coords) +
          (next ? haversineKm(ordered[i].coords, next) : 0);
        if (swappedDist + 0.01 < currentDist) {
          const slice = ordered.slice(i, j + 1).reverse();
          ordered.splice(i, j - i + 1, ...slice);
          improved = true;
        }
      }
    }
  }

  return ordered;
}

async function orderClustersRoadNetwork<T>(
  origin: LatLng,
  clusters: StopCluster<T>[]
): Promise<StopCluster<T>[] | null> {
  if (clusters.length < 2 || clusters.length > 40) return null;
  const coordsParam = [origin, ...clusters.map((c) => c.coords)]
    .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}`)
    .join(';');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `https://router.project-osrm.org/trip/v1/driving/${coordsParam}?source=first&roundtrip=false`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      code?: string;
      waypoints?: Array<{ waypoint_index: number }>;
    };
    if (data.code !== 'Ok' || !Array.isArray(data.waypoints) || data.waypoints.length !== clusters.length + 1) {
      return null;
    }

    // waypoints[i] corresponds to input index i (0 is origin, 1..N are clusters)
    const pairs = clusters.map((cluster, idx) => ({
      cluster,
      order: data.waypoints![idx + 1]?.waypoint_index ?? idx + 1,
    }));
    pairs.sort((a, b) => a.order - b.order);
    return pairs.map((p) => p.cluster);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Only contact known Google short-link hosts. Read the destination from the
// redirect itself so an unrelated URL never becomes a server-side request.
export async function expandPin(link: string, signal: AbortSignal): Promise<LatLng | null> {
  try {
    let url = new URL(link);
    for (let hop = 0; hop < 3; hop++) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
      if (url.hostname !== 'maps.app.goo.gl' &&
          !(url.hostname === 'goo.gl' && url.pathname.startsWith('/maps/'))) return null;
      const response = await fetch(url, { redirect: 'manual', signal });
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || response.status < 300 || response.status >= 400) return null;
      url = new URL(location, url);
      if (url.protocol === 'https:' && /^(?:(?:www|maps)\.)?google\.(?:com|co\.in)$/.test(url.hostname)) {
        return extractCoordsFromLink(url.href);
      }
    }
  } catch {
    // Keep the customer visible for manual navigation if the pin cannot be read.
  }
  return null;
}

export interface RouteTarget {
  client_id: string;
  meal_type?: string;
  gmap_link?: string | null;
}

export type WithRouteMeta<T> = T & {
  route_stop_number: number | null;
  route_stop_group_size: number;
  route_coords: LatLng | null;
};

/**
 * Optimizes delivery rows per meal slot starting from Kitchen HQ, grouping
 * multiple orders at the same pin into one shared stop number.
 */
export async function optimizeDeliveriesForToday<T extends RouteTarget>(
  rows: T[],
  pool: Pool
): Promise<WithRouteMeta<T>[]> {
  if (rows.length === 0) return [];

  let kitchen = DEFAULT_KITCHEN_COORDS;
  let coordsCache: Record<string, { lat: number; lng: number; src: string }> = {};

  try {
    const { rows: settingsRows } = await pool.query(
      `SELECT setting_key, setting_value
       FROM site_settings
       WHERE setting_key IN ('kitchen_lat', 'kitchen_lng', 'kitchen_gmap_link', 'client_coords_cache')`
    );
    const map = new Map<string, string>(settingsRows.map((r) => [r.setting_key, r.setting_value]));
    const kLat = Number(map.get('kitchen_lat'));
    const kLng = Number(map.get('kitchen_lng'));
    if (!Number.isNaN(kLat) && !Number.isNaN(kLng) && kLat !== 0 && kLng !== 0) {
      kitchen = { lat: kLat, lng: kLng };
    } else if (map.get('kitchen_gmap_link')) {
      const parsed = extractCoordsFromLink(map.get('kitchen_gmap_link'));
      if (parsed) kitchen = parsed;
    }
    if (map.get('client_coords_cache')) {
      coordsCache = JSON.parse(map.get('client_coords_cache') || '{}') || {};
    }
  } catch {
    // site_settings may not exist in minimal setups; use defaults
  }

  // Older cache entries could be guesses based on a typed address. Reuse
  // only locations extracted from the same saved pin using the new rules.
  const resolvedByClient = new Map<string, LatLng | null>();
  const pending = new Map<string, string[]>();
  let cacheDirty = false;
  for (const row of rows) {
    if (resolvedByClient.has(row.client_id)) continue;
    const link = row.gmap_link?.trim() || '';
    const direct = extractCoordsFromLink(link);
    resolvedByClient.set(row.client_id, direct);
    if (direct || !link) continue;
    const cached = coordsCache[row.client_id];
    if (cached?.src === 'pin:v1:' + link && validPin(cached.lat, cached.lng)) {
      resolvedByClient.set(row.client_id, { lat: cached.lat, lng: cached.lng });
      continue;
    }
    const clients = pending.get(link) || [];
    clients.push(row.client_id);
    pending.set(link, clients);
  }

  // Resolve distinct short links with bounded concurrency and one shared deadline.
  // A later refresh retries unresolved pins, including those beyond the first five.
  if (pending.size) {
    const signal = AbortSignal.timeout(3000);
    const queue = pending.entries();
    await Promise.all(Array.from({ length: Math.min(4, pending.size) }, async () => {
      for (const [link, ids] of queue) {
        if (signal.aborted) break;
        const pin = await expandPin(link, signal);
        if (!pin) continue;
        for (const id of ids) {
          resolvedByClient.set(id, pin);
          coordsCache[id] = { ...pin, src: 'pin:v1:' + link };
        }
        cacheDirty = true;
      }
    }));
  }

  if (cacheDirty && process.env.READ_ONLY_MODE !== 'true') {
    await pool
      .query(
        `INSERT INTO site_settings (setting_key, setting_value, updated_at)
         VALUES ('client_coords_cache', $1, NOW())
         ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()`,
        [JSON.stringify(coordsCache)]
      )
      .catch(() => {});
  }

  // Optimize stops independently per meal slot (Breakfast / Lunch / Dinner)
  const byMeal = new Map<string, T[]>();
  for (const r of rows) {
    const meal = r.meal_type || 'Lunch';
    const list = byMeal.get(meal) || [];
    list.push(r);
    byMeal.set(meal, list);
  }

  const output: WithRouteMeta<T>[] = [];
  for (const [, mealRows] of byMeal) {
    const { clusters, unresolved } = groupStopsByCoords(
      mealRows.map((item) => ({ item, coords: resolvedByClient.get(item.client_id) ?? null }))
    );

    const roadOrdered = await orderClustersRoadNetwork(kitchen, clusters);
    const orderedClusters = roadOrdered ?? orderClustersHeuristic(kitchen, clusters);

    orderedClusters.forEach((cluster, idx) => {
      const stopNumber = idx + 1;
      for (const item of cluster.items) {
        output.push({
          ...item,
          route_stop_number: stopNumber,
          route_stop_group_size: cluster.items.length,
          route_coords: cluster.coords,
        });
      }
    });

    for (const item of unresolved) {
      output.push({
        ...item,
        route_stop_number: null,
        route_stop_group_size: 1,
        route_coords: null,
      });
    }
  }

  return output;
}
