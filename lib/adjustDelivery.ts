import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { planSchedule, quantityColumns, quantityJoin } from '@/lib/deliveryQuantity';

interface Adjustment {
  client_id: string;
  date: string;
  meal_type: string;
  delivery_id?: string;
  expected_qty?: number;
  expected_plan_qty?: number;
  skip_qty?: number;
  subscription_id?: string;
  add_qty?: number;
}

function fail(error: string, status = 400) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function adjustDelivery(input: Adjustment, adminId: string, restore = false) {
  const { client_id, date, meal_type, skip_qty, add_qty, expected_qty, expected_plan_qty } = input;
  if (!client_id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || !['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
    return fail('Choose a delivery date, client and meal.');
  }
  if (new Date(date + 'T00:00:00Z').getUTCDay() === 0) return fail('Sunday is not a delivery day.');

  const changing = add_qty !== undefined || skip_qty !== undefined;
  if (changing && (restore || (add_qty !== undefined && skip_qty !== undefined)
      || !Number.isSafeInteger(expected_qty) || !Number.isSafeInteger(add_qty ?? skip_qty)
      || (add_qty ?? skip_qty ?? 0) < 1 || (add_qty ?? 0) > 10)) {
    return fail('Choose a whole number of boxes within the displayed range.');
  }

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Use the same client lock as other skip writers before locking a delivery.
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [client_id]);
    const { rows: [row] } = await db.query(
      `SELECT dd.id, dd.status, dd.meal_qty_override, dd.skip_request_id,
              sr.status AS request_status, ${quantityColumns}
       FROM daily_deliveries dd
       ${quantityJoin('$1', '$2')}
       LEFT JOIN skip_requests sr ON sr.client_id = dd.client_id
         AND sr.date = dd.date AND sr.meal_type = dd.meal_type
       WHERE dd.date = $1 AND dd.client_id = $2 AND dd.meal_type = $3
       FOR UPDATE OF dd`,
      [date, client_id, meal_type]
    );
    const fullRestore = restore && row?.status === 'skipped';
    if (!row || (input.delivery_id !== undefined && input.delivery_id !== row.id)
        || (expected_qty !== undefined && expected_qty !== row.meal_qty)
        || (skip_qty === undefined && expected_plan_qty !== undefined && expected_plan_qty !== row.plan_qty)
        || (!fullRestore && (!['pending', 'assigned'].includes(row.status)
          || row.skip_request_id || ['pending', 'approved'].includes(row.request_status)
          || (restore && row.meal_qty_override == null)))) {
      await db.query('ROLLBACK');
      return fail('This delivery changed. Close this window and check the updated list.', 409);
    }
    if (skip_qty !== undefined) {
      // Every quantity skip earns replacement boxes on the selected subscription.
      // Legacy callers may omit the plan only when there is exactly one choice.
      const scheduled = await db.query(`SELECT * FROM (${planSchedule('$1', '$2')}) q WHERE q.meal_type=$3`,
        [date, client_id, meal_type]);
      const plan = input.subscription_id
        ? scheduled.rows.find(p => p.subscription_id === input.subscription_id)
        : scheduled.rows.length === 1 ? scheduled.rows[0] : null;
      if (!plan || row.meal_qty_override != null || skip_qty > plan.plan_qty || skip_qty > row.meal_qty
          || (expected_plan_qty !== undefined && expected_plan_qty !== plan.plan_qty)) {
        await db.query('ROLLBACK');
        return fail('Choose the subscription to skip and check its current box quantity.', 409);
      }
      const created = await db.query(`INSERT INTO plan_skip_requests
        (id,client_id,subscription_id,date,meal_type,skip_qty,status,requested_by,reviewed_by,reviewed_at)
        VALUES($1,$2,$3,$4,$5,$6,'approved',$7,$7,now())
        ON CONFLICT(subscription_id,date,meal_type) DO UPDATE SET status='approved',skip_qty=EXCLUDED.skip_qty,
          requested_by=$7,requested_at=now(),reviewed_by=$7,reviewed_at=now(),cancelled_by=NULL,cancelled_at=NULL
        WHERE plan_skip_requests.status IN ('rejected','cancelled') RETURNING id`,
        [randomUUID(), client_id, plan.subscription_id, date, meal_type, skip_qty, adminId]);
      if (!created.rowCount) {
        await db.query('ROLLBACK');
        return fail('This plan already has a skip request for this date.', 409);
      }
      const next = row.meal_qty - skip_qty;
      if (next === 0) await db.query("UPDATE daily_deliveries SET status='skipped' WHERE id=$1", [row.id]);
      await db.query('COMMIT');
      return NextResponse.json({ success: true, data: { meal_qty: next } });
    }
    const planRequests = await db.query(`SELECT 1 FROM plan_skip_requests
      WHERE client_id=$1 AND date=$2 AND meal_type=$3 AND status IN ('pending','approved') LIMIT 1`,
      [client_id, date, meal_type]);
    if (planRequests.rowCount) {
      await db.query('ROLLBACK');
      return fail('This delivery has a plan-specific skip request. Review that request before changing boxes.', 409);
    }

    // Older single-meal requests without a quantity still skip the whole delivery.
    const next = restore ? row.plan_qty : add_qty !== undefined
      ? row.meal_qty + add_qty
      : row.meal_qty - (skip_qty ?? row.meal_qty);
    if (next < 0 || next > 2147483647) {
      await db.query('ROLLBACK');
      return fail('Quantity is outside the allowed range.');
    }

    if (fullRestore) {
      await db.query(
        `UPDATE daily_deliveries
         SET status = CASE WHEN delivery_person_id IS NULL THEN 'pending' ELSE 'assigned' END,
             meal_qty_override = NULL, client_skip_qty = 0, skip_request_id = NULL
         WHERE id = $1`, [row.id]
      );
      await db.query(
        `DELETE FROM skip_requests WHERE client_id = $1 AND date = $2 AND meal_type = $3
         AND is_admin_initiated AND status = 'approved'`, [client_id, date, meal_type]
      );
      await db.query(
        `UPDATE skip_requests SET status = 'rejected', approved_at = NULL, approved_by = NULL
         WHERE client_id = $1 AND date = $2 AND meal_type = $3 AND NOT is_admin_initiated
           AND status = 'approved'`, [client_id, date, meal_type]
      );
    } else if (next === 0) {
      // Only a full skip earns an extension. One request covers all boxes.
      await db.query(
        `WITH approved AS (
           INSERT INTO skip_requests (id, client_id, date, meal_type, status, is_admin_initiated, requested_by, approved_by, approved_at)
           VALUES ($1, $2, $3, $4, 'approved', true, $5, $5, NOW())
           ON CONFLICT (client_id, date, meal_type) DO UPDATE
             SET status = 'approved', is_admin_initiated = true, requested_by = $5, approved_by = $5, approved_at = NOW()
           RETURNING id
         )
         UPDATE daily_deliveries SET status = 'skipped', meal_qty_override = NULL, client_skip_qty = 0,
           skip_request_id = approved.id FROM approved WHERE daily_deliveries.id = $6`,
        [`skip_${randomUUID().replace(/-/g, '').slice(0, 12)}`, client_id, date, meal_type, adminId, row.id]
      );
    } else {
      await db.query('UPDATE daily_deliveries SET meal_qty_override = $1, client_skip_qty = CASE WHEN $3 THEN 0 ELSE client_skip_qty END WHERE id = $2',
        [next === row.plan_qty ? null : next, row.id, restore || next === row.plan_qty]);
    }
    await db.query('COMMIT');
    return NextResponse.json({ success: true, data: { meal_qty: next } });
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    db.release();
  }
}
