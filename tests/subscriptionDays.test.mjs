import test from 'node:test';
import assert from 'node:assert/strict';
import { addServiceDays, countServiceDays, getCurrentActiveSubscriptions, getMealEffectiveEnd, getMealPlanQuantity, summarizeMealPlans } from '../lib/dateUtils.ts';

test('approved dinner skips extend the date by service days, excluding Sundays', () => {
  const plan = { id: 'test', status: 'active', start_date: '2026-11-04', end_date: '2026-12-03', subscribe_lunch: false, subscribe_dinner: true };
  const skipped = ['2026-11-07','2026-11-09','2026-11-10','2026-11-12','2026-11-13','2026-11-14','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-21','2026-11-23','2026-12-14'].map(date => ({ meal_type: 'Dinner', date }));
  assert.equal(countServiceDays(new Date('2026-11-04T12:00:00'), new Date('2026-12-03T12:00:00')), 26);
  assert.equal(addServiceDays('2026-12-03', 14).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), '2026-12-19');
  assert.equal(getCurrentActiveSubscriptions([plan], skipped, '2026-12-19').length, 1);
  assert.equal(getCurrentActiveSubscriptions([plan], skipped, '2026-12-21').length, 0);
});

test('a full skip extends each overlapping plan without reviving an older renewal', () => {
  const base = { status: 'active', start_date: '2026-12-14', end_date: '2026-12-19', subscribe_lunch: false, subscribe_dinner: true };
  const plans = [{ ...base, id: 'one' }, { ...base, id: 'two' }];
  const skips = [{ meal_type: 'Dinner', date: '2026-12-16' }];
  assert.deepEqual(plans.map(plan => getMealEffectiveEnd(plan, 'Dinner', skips)), ['2026-12-21', '2026-12-21']);
  assert.equal(getCurrentActiveSubscriptions(plans, skips, '2026-12-21').length, 2);
  assert.equal(getCurrentActiveSubscriptions(plans, skips, '2026-12-22').length, 0);
  const prior = { ...base, id: 'prior', start_date: '2026-11-01', end_date: '2026-11-05' };
  assert.equal(getMealEffectiveEnd(prior, 'Dinner', skips), '2026-11-05');
  assert.equal(getCurrentActiveSubscriptions([prior, ...plans], skips, '2026-12-21').length, 2);
});

test('an upcoming skip or a skip on the evaluation date cannot revive an ended plan', () => {
  const plan = { id: 'plan', status: 'active', start_date: '2026-12-01', end_date: '2026-12-19', subscribe_lunch: false, subscribe_dinner: true };
  const skipped = [{ meal_type: 'Dinner', date: '2026-12-18' }, { meal_type: 'Dinner', date: '2026-12-23' }];
  assert.equal(getCurrentActiveSubscriptions([plan], skipped, '2026-12-21').length, 1);
  assert.equal(getCurrentActiveSubscriptions([plan], skipped, '2026-12-22').length, 0);
  assert.equal(getCurrentActiveSubscriptions([plan], skipped, '2026-12-23').length, 0);
});

test('meal summary selects only the meals still covered and sums overlapping quantities', () => {
  const plans = [
    { id: 'one', status: 'active', start_date: '2026-12-14', end_date: '2026-12-21', subscribe_lunch: false, subscribe_dinner: true, dinner_qty: 1 },
    { id: 'two', status: 'active', start_date: '2026-12-14', end_date: '2026-12-21', subscribe_lunch: false, subscribe_dinner: true, dinner_qty: 2 },
    { id: 'old-lunch', status: 'active', start_date: '2026-11-01', end_date: '2026-11-07', subscribe_lunch: true, subscribe_dinner: false },
  ];
  const skips = [{ meal_type: 'Dinner', date: '2026-12-19' }, { meal_type: 'Lunch', date: '2026-12-20' }];
  const summary = summarizeMealPlans(plans, skips, '2026-12-22');
  assert.deepEqual(summary.Dinner, { status: 'active', start: '2026-12-14', end: '2026-12-22', extensionDays: 1, remainingSkips: 0, quantity: 3 });
  assert.equal(summary.Lunch.status, 'expired');
});

test('only skips within a plan count, including an extension, and Sunday does not count', () => {
  const plan = { id: 'plan', status: 'active', start_date: '2026-12-14', end_date: '2026-12-19', subscribe_lunch: false, subscribe_dinner: true };
  const skips = ['2026-12-13', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-24']
    .map(date => ({ meal_type: 'Dinner', date }));
  assert.equal(getMealEffectiveEnd(plan, 'Dinner', skips), '2026-12-22');
  assert.equal(getCurrentActiveSubscriptions([plan], skips, '2026-12-22').length, 1);
  assert.equal(getCurrentActiveSubscriptions([plan], skips, '2026-12-23').length, 0);
  assert.equal(summarizeMealPlans([plan], skips, '2026-12-23').Dinner.remainingSkips, 0);
});

test('future renewals are upcoming and cancelled plans never create meals', () => {
  const base = { start_date: '2026-12-25', end_date: '2027-01-20', subscribe_lunch: false, subscribe_dinner: true };
  const future = { ...base, id: 'future', status: 'active' };
  const cancelled = { ...base, id: 'cancelled', status: 'cancelled', subscribe_lunch: true };
  const summary = summarizeMealPlans([future, cancelled], [], '2026-12-22');
  assert.equal(summary.Dinner.status, 'not_started');
  assert.equal(summary.Lunch.status, 'none');
  assert.equal(getCurrentActiveSubscriptions([future, cancelled], [], '2026-12-22').length, 0);
});

test('a partial plan skip replaces exactly the skipped boxes and stays with the chosen plan', () => {
  const a = { id: 'a', status: 'active', start_date: '2026-12-14', end_date: '2026-12-19', subscribe_lunch: false, subscribe_dinner: true, dinner_qty: 3 };
  const b = { ...a, id: 'b', dinner_qty: 1 };
  const skips = [{ meal_type: 'Dinner', date: '2026-12-17', subscription_id: 'a', skip_qty: 1 }];
  assert.equal(getMealEffectiveEnd(a, 'Dinner', skips), '2026-12-21');
  assert.equal(getMealEffectiveEnd(b, 'Dinner', skips), '2026-12-19');
  assert.equal(getMealPlanQuantity(a, 'Dinner', skips, '2026-12-21'), 1);
  assert.equal(getMealPlanQuantity(b, 'Dinner', skips, '2026-12-21'), 0);
  assert.equal(getMealPlanQuantity(a, 'Dinner', skips, '2026-12-22'), 0);
  const again = [...skips, { meal_type: 'Dinner', date: '2026-12-21', subscription_id: 'a', skip_qty: 1 }];
  assert.equal(getMealEffectiveEnd(a, 'Dinner', again), '2026-12-22');
  assert.equal(getMealPlanQuantity(a, 'Dinner', again, '2026-12-22'), 1);
});
