import assert from 'node:assert/strict';
import test from 'node:test';
import { boxReturn } from '../lib/boxReturns.ts';
import { getCurrentActiveSubscriptions } from '../lib/dateUtils.ts';
import { buildMultiStopRouteUrls } from '../lib/routeLinks.ts';
import { extractCoordsFromLink } from '../lib/routeOptimizer.ts';

test('only current overlapping subscriptions count before renewal', () => {
  const base = { status: 'active', subscribe_dinner: true, start_date: '2026-12-01', end_date: '2026-12-31', dinner_qty: 3 };
  const plans = [base, { ...base, dinner_qty: 2, end_date: '2026-12-21' },
    { ...base, dinner_qty: 1, start_date: '2027-01-01', end_date: '2027-01-31' }];
  const count = day => getCurrentActiveSubscriptions(plans, [], day).reduce((sum, s) => sum + s.dinner_qty, 0);
  assert.equal(count('2026-12-19'), 5);
  assert.equal(count('2026-12-22'), 3);
  assert.equal(count('2027-01-02'), 1);
});

test('partial and complete returns use counts per delivery', () => {
  assert.deepEqual(boxReturn('not_returned', 3, 1), { status: 'not_returned', returned: 1 });
  assert.deepEqual(boxReturn('not_returned', 3, 3), { status: 'returned', returned: 3 });
  assert.deepEqual(boxReturn('returned', 3), { status: 'returned', returned: 3 });
  for (const invalid of [-1, 4, 1.5, '2']) assert.equal(boxReturn('not_returned', 3, invalid), null);
});

test('remaining route numbers stay aligned and each link fits mobile browsers', () => {
  const stops = [2, 3, 3, 5, 6, 8].map(n => ({ route_stop_number: n, route_coords: {lat: 13 + n / 100, lng: 80} }));
  const links = buildMultiStopRouteUrls(stops);
  assert.equal(links.length, 2);
  assert.match(links[0].label, /2, 3, 5, 6$/);
  assert.match(links[1].label, /Stop 8$/);
  assert.equal(new URL(links[0].url).searchParams.get('waypoints').split('|').length, 3);
});

test('pin parsing accepts encoded coordinates and rejects invalid positions', () => {
  assert.deepEqual(extractCoordsFromLink('https://maps.google.com/?q=13.02%2C80.25'), {lat: 13.02, lng: 80.25});
  assert.equal(extractCoordsFromLink('https://maps.google.com/?q=95.01,80.25'), null);
});
