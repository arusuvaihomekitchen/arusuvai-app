import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { todayIST } from '@/lib/dateUtils';
import { planSchedule, quantityJoin } from '@/lib/deliveryQuantity';
import type { ApiResponse } from '@/types';

function checkClientCutoff(date: string, meal_type: string): string | null {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (date < today) return 'Past dates cannot be modified.';
  if (date !== today) return null;

  const now = new Date();
  const istTimeStr = now.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour12: false });
  const [hour, minute] = istTimeStr.split(':').map(Number);
  const timeInMinutes = hour * 60 + minute;

  if (meal_type === 'Breakfast' && timeInMinutes >= 6 * 60) {
    return 'Breakfast skips for today must be requested before 6:00 AM.';
  }
  if (meal_type === 'Lunch' && timeInMinutes >= 8 * 60) {
    return 'Lunch skips for today must be requested before 8:00 AM.';
  }
  if (meal_type === 'Dinner' && timeInMinutes >= 15 * 60) {
    return 'Dinner skips for today must be requested before 3:00 PM.';
  }
  return null;
}

function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value && new Date(value).getUTCDay() !== 0;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'client') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const dates = req.nextUrl.searchParams.getAll('date');
    if (dates.length) {
      if (dates.length > 62 || !dates.every(validDay)) {
        return NextResponse.json({ success: false, error: 'Choose up to 62 service dates.' }, { status: 400 });
      }
      const result = await pool.query(
        `SELECT days.day AS date, q.meal_type, q.plan_qty AS meal_qty, q.subscription_id,
                q.type AS plan_type, q.start_date AS plan_start, q.end_date AS plan_end,
                (SELECT COUNT(*)::int + 1 FROM subscriptions earlier WHERE earlier.client_id = s.client_id
                  AND (earlier.created_at, earlier.id) < (s.created_at, s.id)) AS plan_number
         FROM unnest($2::date[]) days(day)
         CROSS JOIN LATERAL (${planSchedule('days.day', '$1')}) q
         JOIN subscriptions s ON s.id = q.subscription_id
         LEFT JOIN daily_deliveries dd ON dd.client_id = $1 AND dd.date = days.day AND dd.meal_type = q.meal_type
         LEFT JOIN skip_requests old ON old.client_id = $1 AND old.date = days.day
           AND old.meal_type = q.meal_type AND old.status IN ('pending', 'approved')
         LEFT JOIN plan_skip_requests ps ON ps.subscription_id = q.subscription_id AND ps.date = days.day
           AND ps.meal_type = q.meal_type AND ps.status IN ('pending', 'approved')
         WHERE (dd.status IS NULL OR dd.status IN ('pending', 'assigned'))
           AND dd.meal_qty_override IS NULL AND old.id IS NULL AND ps.id IS NULL
         ORDER BY days.day, q.meal_type, q.start_date, q.subscription_id`,
        [session.id, dates]
      );
      return NextResponse.json({ success: true, data: result.rows });
    }
    const [result, partialRes, planRes] = await Promise.all([
      pool.query('SELECT * FROM skip_requests WHERE client_id = $1 ORDER BY date DESC, requested_at DESC', [session.id]),
      pool.query(
        `SELECT id, date, meal_type, status, meal_qty_override,
                meal_qty_override + client_skip_qty AS plan_qty
         FROM daily_deliveries
         WHERE client_id = $1 AND client_skip_qty > 0 AND meal_qty_override IS NOT NULL
           AND status IN ('pending', 'assigned') AND date >= $2
         ORDER BY date DESC, meal_type`,
        [session.id, todayIST()]
      ),
      pool.query(`SELECT ps.*, s.type AS plan_type, s.start_date AS plan_start, s.end_date AS plan_end,
                    (SELECT COUNT(*)::int + 1 FROM subscriptions earlier WHERE earlier.client_id = s.client_id
                      AND (earlier.created_at, earlier.id) < (s.created_at, s.id)) AS plan_number
                  FROM plan_skip_requests ps JOIN subscriptions s ON s.id = ps.subscription_id
                  WHERE ps.client_id = $1 ORDER BY ps.date DESC, ps.requested_at DESC`, [session.id]),
    ]);
    return NextResponse.json({ success: true, data: result.rows, partialSkips: partialRes.rows, planSkips: planRes.rows });
  } catch (err) {
    console.error('[client/skip-requests GET]', err);
    return NextResponse.json({ success: false, error: 'Could not load skips.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (session?.role !== 'client') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const { date, meal_type, skip_qty, expected_qty, subscription_id } = await req.json();
  if (!validDay(date) || !['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
    return NextResponse.json({ success: false, error: 'Choose a valid meal and service date.' }, { status: 400 });
  }
  if (typeof subscription_id !== 'string' || !subscription_id) {
    return NextResponse.json({ success: false, error: 'Choose the subscription plan to skip.' }, { status: 400 });
  }
  const cutoff = checkClientCutoff(date, meal_type);
  if (cutoff) return NextResponse.json({ success: false, error: cutoff }, { status: 400 });

  const db = await pool.connect();
  const args = [session.id, date, meal_type];
  try {
    await db.query('BEGIN');
    const fail = async (error: string, status = 409) => {
      await db.query('ROLLBACK');
      return NextResponse.json({ success: false, error }, { status });
    };
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [session.id]);
    const plan = await db.query('SELECT id FROM subscriptions WHERE id=$1 AND client_id=$2 FOR UPDATE', [subscription_id, session.id]);
    if (!plan.rowCount) return await fail('Subscription plan not found.', 404);
    // Create and lock the same row admin adjusts, even before the daily list has been opened.
    await db.query(
      `INSERT INTO daily_deliveries (id, client_id, date, meal_type, status, meal_choice, meal_choice_overridden_by_admin)
       SELECT $4, $1, $2, $3, 'pending', COALESCE(c.meal_choice, 'default'), COALESCE(c.is_admin_override, false)
       FROM (SELECT 1) seed
       LEFT JOIN client_meal_selections c ON c.client_id = $1 AND c.date = $2 AND c.meal_type = $3
       ON CONFLICT (client_id, date, meal_type) DO NOTHING`,
      [...args, 'del_' + randomUUID()]
    );
    const { rows: [dd] } = await db.query(
      `SELECT dd.id, dd.status, dd.client_skip_qty, dd.meal_qty_override
       FROM daily_deliveries dd
       WHERE dd.client_id = $1 AND dd.date = $2 AND dd.meal_type = $3 FOR UPDATE OF dd`, args
    );
    const scheduled = await db.query(`SELECT plan_qty FROM (${planSchedule('$2', '$1')}) q
      WHERE q.subscription_id = $3 AND q.meal_type = $4`, [session.id, date, subscription_id, meal_type]);
    const planQty = scheduled.rows[0]?.plan_qty;
    if (!planQty) return await fail('This plan does not cover the selected meal and date.', 400);
    if (!dd || !['pending', 'assigned'].includes(dd.status) || dd.client_skip_qty || dd.meal_qty_override != null ||
        (expected_qty !== undefined && expected_qty !== planQty)) {
      return await fail('Your scheduled boxes changed. Check the updated quantity and try again.');
    }
    const existing = await db.query(
      `SELECT id FROM skip_requests WHERE client_id = $1 AND date = $2 AND meal_type = $3 AND status <> 'rejected'`, args
    );
    if (existing.rowCount) return await fail('This meal already has a skip request.');
    const skip = skip_qty === undefined ? planQty : skip_qty;
    if (!Number.isSafeInteger(skip) || skip < 1 || skip > planQty) {
      return await fail(`Choose between 1 and ${planQty} boxes to skip.`, 400);
    }
    const result = await db.query(
      `INSERT INTO plan_skip_requests (id, client_id, subscription_id, date, meal_type, skip_qty, status, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$2)
       ON CONFLICT (subscription_id, date, meal_type) DO UPDATE
         SET status='pending', skip_qty=EXCLUDED.skip_qty, requested_at=NOW(), reviewed_at=NULL, reviewed_by=NULL,
             cancelled_at=NULL, cancelled_by=NULL
         WHERE plan_skip_requests.status IN ('rejected', 'cancelled')
       RETURNING *`, [randomUUID(), session.id, subscription_id, date, meal_type, skip]
    );
    if (!result.rowCount) return await fail('This meal already has a skip request.');
    await db.query('COMMIT');
    return NextResponse.json({ success: true, data: result.rows[0] }, { status: 201 });
  } catch (err) {
    await db.query('ROLLBACK');
    console.error('[client/skip-requests POST]', err);
    return NextResponse.json({ success: false, error: 'Could not save this skip.' }, { status: 500 });
  } finally {
    db.release();
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'client') return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const requestId = searchParams.get('request_id');
    if (requestId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return NextResponse.json({ success: false, error: 'Invalid request.' }, { status: 400 });
      }
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const initial = await db.query('SELECT * FROM plan_skip_requests WHERE id=$1 AND client_id=$2', [requestId, session.id]);
        if (!initial.rowCount) { await db.query('ROLLBACK'); return NextResponse.json({ success: false, error: 'Request not found.' }, { status: 404 }); }
        const item = initial.rows[0];
        await db.query('SELECT id FROM subscriptions WHERE id=$1 FOR UPDATE', [item.subscription_id]);
        await db.query('SELECT id FROM daily_deliveries WHERE client_id=$1 AND date=$2 AND meal_type=$3 FOR UPDATE', [session.id, item.date, item.meal_type]);
        const locked = await db.query('SELECT * FROM plan_skip_requests WHERE id=$1 AND client_id=$2 FOR UPDATE', [requestId, session.id]);
        const current = locked.rows[0];
        if (!current || current.status !== 'pending') { await db.query('ROLLBACK'); return NextResponse.json({ success: false, error: 'Only a pending request can be cancelled. Contact the admin if it was already approved.' }, { status: 409 }); }
        const cutoff = checkClientCutoff(String(current.date).slice(0, 10), current.meal_type);
        if (cutoff) { await db.query('ROLLBACK'); return NextResponse.json({ success: false, error: cutoff }, { status: 400 }); }
        await db.query(`UPDATE plan_skip_requests SET status='cancelled', reviewed_at=NOW(), reviewed_by=$2 WHERE id=$1`, [requestId, session.id]);
        await db.query('COMMIT');
        return NextResponse.json({ success: true });
      } catch (err) { await db.query('ROLLBACK'); throw err; }
      finally { db.release(); }
    }
    const deliveryId = searchParams.get('delivery_id');
    if (!deliveryId) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'delivery_id is required' }, { status: 400 });
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const ddRes = await db.query(
        `SELECT dd.*, qty.plan_qty FROM daily_deliveries dd
         ${quantityJoin('dd.date', 'dd.client_id')}
         WHERE dd.id = $1 AND dd.client_id = $2
         FOR UPDATE OF dd`,
        [deliveryId, session.id]
      );
      const dd = ddRes.rows[0];
      if (!dd?.client_skip_qty || !dd.plan_qty || dd.meal_qty_override == null) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Partial skip not found' }, { status: 404 });
      }
      if (!['pending', 'assigned'].includes(dd.status)) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Delivery can no longer be restored.' }, { status: 409 });
      }
      const cutoffErr = checkClientCutoff(String(dd.date).slice(0, 10), dd.meal_type);
      if (cutoffErr) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: cutoffErr }, { status: 400 });
      }

      const restored = dd.meal_qty_override + dd.client_skip_qty;
      await db.query(`UPDATE daily_deliveries SET meal_qty_override = $2, client_skip_qty = 0 WHERE id = $1`,
        [deliveryId, restored === dd.plan_qty ? null : restored]);
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true });
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  } catch (err) {
    console.error('[client/skip-requests DELETE]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
