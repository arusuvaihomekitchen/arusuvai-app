import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMultiStopRouteUrls } from '../lib/routeLinks.ts';
import {
  DEFAULT_KITCHEN_COORDS,
  extractCoordsFromLink,
  groupStopsByCoords,
  orderClustersHeuristic,
  optimizeDeliveriesForToday,
} from '../lib/routeOptimizer.ts';

test('extracts coordinates from pin links and place URLs', () => {
  assert.deepEqual(
    extractCoordsFromLink('https://www.google.com/maps?q=13.0418,80.2341'),
    { lat: 13.0418, lng: 80.2341 }
  );
  assert.deepEqual(
    extractCoordsFromLink('https://www.google.com/maps/place/Test/@13.0604,80.2750,17z/data=!3d13.0612!4d80.2761'),
    { lat: 13.0612, lng: 80.2761 }
  );
  assert.equal(extractCoordsFromLink('https://maps.app.goo.gl/abc123'), null);
});

test('groups 4 deliveries at one location into 1 stop and sequences nearest-first from Kitchen HQ', () => {
  const sameSpot = { lat: 13.04201, lng: 80.23401 };
  const farSpot = { lat: 12.9800, lng: 80.2200 };
  const nearSpot = { lat: 13.0580, lng: 80.2710 };

  const items = [
    { item: { id: 'far-1' }, coords: farSpot },
    { item: { id: 'apt-1' }, coords: sameSpot },
    { item: { id: 'apt-2' }, coords: { lat: 13.04204, lng: 80.23402 } },
    { item: { id: 'near-1' }, coords: nearSpot },
    { item: { id: 'apt-3' }, coords: sameSpot },
    { item: { id: 'apt-4' }, coords: sameSpot },
  ];

  const { clusters, unresolved } = groupStopsByCoords(items);
  assert.equal(unresolved.length, 0);
  assert.equal(clusters.length, 3);

  const ordered = orderClustersHeuristic(DEFAULT_KITCHEN_COORDS, clusters);
  assert.equal(ordered[0].items[0].id, 'near-1');
  assert.equal(ordered[1].items.length, 4);
  assert.equal(ordered[2].items[0].id, 'far-1');
});

test('map center and directions origin never replace a missing pin', () => {
  assert.equal(extractCoordsFromLink('https://www.google.com/maps/place/Office/@13.012,80.034,15z'), null);
  assert.equal(extractCoordsFromLink('https://www.google.com/maps/dir/?origin=13.02,80.22'), null);
  assert.deepEqual(extractCoordsFromLink('https://www.google.com/maps/dir/?origin=13.02,80.22&destination=13.06%2C80.25'),
    { lat: 13.06, lng: 80.25 });
});

test('ambiguous directions and non-Google links cannot supply a pin', () => {
  assert.equal(extractCoordsFromLink('https://www.google.com/maps/dir/First/Second/data=!3d13.041!4d80.201!3d13.055!4d80.255'), null);
  assert.equal(extractCoordsFromLink('https://example.org/?q=13.03,80.24'), null);
  assert.deepEqual(extractCoordsFromLink('https://www.google.com/maps/dir/?destination=13.02,80.22&data=!3d13.066!4d80.255'), {lat: 13.02, lng: 80.22});
});

test('only saved pins enter the route, including after an old address was cached', async t => {
  const short = 'https://maps.app.goo.gl/demo';
  const old = { missing: { src: '|Office|600001', lat: 13.01, lng: 80.03 },
    link: { src: short + '|Office|600001', lat: 13.01, lng: 80.03 } };
  const pool = { query: async () => ({ rows: [{ setting_key: 'client_coords_cache', setting_value: JSON.stringify(old) }] }) };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return Response.redirect('https://www.google.com/maps/place/Test/@13.0604,80.2750,17z/data=!3d13.0612!4d80.2761');
  });
  const rows = await optimizeDeliveriesForToday([
    { client_id: 'missing', location: 'Office', pincode: '600001' },
    { client_id: 'link', location: 'Office', pincode: '600001', gmap_link: short },
  ], pool);
  assert.deepEqual(calls, [short]);
  assert.deepEqual(rows[0].route_coords, { lat: 13.0612, lng: 80.2761 });
  assert.equal(rows[1].route_stop_number, null);
  assert.equal(rows[1].route_coords, null);
  const route = buildMultiStopRouteUrls(rows);
  assert.equal(route.length, 1);
  assert.equal(new URL(route[0].url).searchParams.get('query'), '13.061200,80.276100');
});

test('unreadable links stay out of the route and all distinct short links are attempted', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return new Response(null, { status: 404 });
  });
  const rows = await optimizeDeliveriesForToday(Array.from({length: 7}, (_, i) => ({
    client_id: String(i), location: 'Office', gmap_link: 'https://maps.app.goo.gl/test' + (i % 6),
  })), { query: async () => ({ rows: [] }) });
  assert.equal(calls.length, 6);
  assert.equal(rows.length, 7);
  assert.deepEqual(buildMultiStopRouteUrls(rows), []);
});
