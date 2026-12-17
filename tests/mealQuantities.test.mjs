import assert from 'node:assert/strict';
import test from 'node:test';
import { describeMeals, requestedQuantities } from '../lib/mealQuantities.ts';

test('registration keeps independent daily quantities and matching confirmation text', () => {
  const meal_types = ['Breakfast', 'Lunch', 'Dinner'];
  const request = { breakfast_qty: 2, lunch_qty: 1, dinner_qty: 3 };
  assert.deepEqual(requestedQuantities(request, meal_types), request);
  assert.equal(describeMeals({ ...request, meal_types }), 'Breakfast ×2, Lunch ×1, Dinner ×3');
});

test('old requests default to one and deselected meals do not keep extra boxes', () => {
  const defaults = { breakfast_qty: 1, lunch_qty: 1, dinner_qty: 1 };
  assert.deepEqual(requestedQuantities({}, ['Dinner']), defaults);
  assert.deepEqual(requestedQuantities({ dinner_qty: 5 }, ['Lunch']), defaults);
});

test('registration only accepts whole counts from 1 to 10 for selected meals', () => {
  for (const dinner_qty of [0, -1, 1.5, 11, '2', null]) {
    assert.equal(requestedQuantities({ dinner_qty }, ['Dinner']), null);
  }
  assert.equal(requestedQuantities({ dinner_qty: 10 }, ['Dinner']).dinner_qty, 10);
});
