import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleForDate, adjustPaymentCycle, PaymentReviewRequired } from '../lib/paymentCycles.ts';

test('billing month is read from the subscription date rather than server timezone', () => {
  assert.deepEqual(cycleForDate('2027-01-01'), { year: 2027, month: 1 });
  assert.deepEqual(cycleForDate('2026-12-31'), { year: 2026, month: 12 });
  assert.throws(() => cycleForDate('2026-13-01'));
});

test('a missing historic payment or a negative balance requires manual review', async () => {
  const missing = { query: async sql => sql.startsWith('SELECT * FROM payments') ? {rowCount:0,rows:[]} : {rowCount:1,rows:[]} };
  await assert.rejects(adjustPaymentCycle(missing, 'client', '2026-12-01', -100), PaymentReviewRequired);
  const inconsistent = { query: async sql => sql.startsWith('SELECT * FROM payments') ? {rowCount:1,rows:[{id:'p', amount:'50.00'}]} : {rowCount:1,rows:[]} };
  await assert.rejects(adjustPaymentCycle(inconsistent, 'client', '2026-12-01', -100), PaymentReviewRequired);
});
