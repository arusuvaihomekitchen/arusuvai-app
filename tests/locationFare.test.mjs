import test from 'node:test';
import assert from 'node:assert/strict';
import { findLocationFare } from '../lib/locationFare.ts';

test('prefers the explicitly named area over a shared pincode', () => {
  const fares = [
    { location: 'East', pincode: '600099', charge: 0 },
    { location: 'West', pincode: '600099', charge: 500 },
  ];
  assert.equal(findLocationFare(fares, 'West', '600099').charge, 500);
  assert.equal(findLocationFare(fares, 'East', '600099').charge, 0);
  assert.equal(findLocationFare(fares, 'Unknown', '600099'), null);
  assert.equal(findLocationFare(fares, 'Unknown', '600001'), null);
  assert.equal(findLocationFare(fares, ' west ', '600001').charge, 500);
});
