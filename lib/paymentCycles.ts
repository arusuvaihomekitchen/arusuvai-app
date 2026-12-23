import type { PoolClient } from 'pg';

export class PaymentReviewRequired extends Error {}

export function cycleForDate(date: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date.slice(0, 10));
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error('Invalid subscription start date.');
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** Call within a transaction. Serializing on the customer also protects a new cycle. */
export async function adjustPaymentCycle(
  db: PoolClient, clientId: string, date: string, delta: number, subscriptionId?: string
) {
  if (!Number.isFinite(delta)) throw new Error('Invalid subscription amount.');
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [clientId]);
  const { year, month } = cycleForDate(date);
  const existing = await db.query('SELECT * FROM payments WHERE client_id=$1 AND year=$2 AND month=$3 FOR UPDATE', [clientId, year, month]);
  if (!existing.rowCount) {
    if (delta < 0) throw new PaymentReviewRequired('Payment record missing. Review the account before changing this plan.');
    await db.query(`INSERT INTO payments(id,client_id,subscription_id,month,year,amount,paid_amount,status)
      VALUES($1,$2,$3,$4,$5,$6,0,'unpaid')`, [`${clientId}-${year}-${month}`, clientId, subscriptionId || null, month, year, delta]);
    return;
  }
  const payment = existing.rows[0];
  const next = Math.round((Number(payment.amount || 0) + delta) * 100) / 100;
  if (next < 0) throw new PaymentReviewRequired('Payment total would become negative. Review the account before changing this plan.');
  await db.query(`UPDATE payments SET amount=$2,
      status=CASE WHEN $2::numeric <= paid_amount AND paid_amount > 0 THEN 'paid' ELSE 'unpaid' END
      WHERE id=$1`, [payment.id, next]);
}
