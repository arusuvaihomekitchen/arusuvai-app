import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_KITCHEN_COORDS,
  extractCoordsFromLink,
  groupStopsByCoords,
  orderClustersHeuristic,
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
