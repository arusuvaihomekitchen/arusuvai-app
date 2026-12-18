import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { todayIST } from '@/lib/dateUtils';
import { planQuantities, quantityJoin } from '@/lib/deliveryQuantity';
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
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const dates = req.nextUrl.searchParams.getAll('date');
    if (dates.length) {
      if (dates.length > 62 || !dates.every(validDay)) {
        return NextResponse.json({ success: false, error: 'Choose up to 62 service dates.' }, { status: 400 });
      }
      const result = await pool.query(
        `SELECT days.day AS date, q.meal_type, COALESCE(dd.meal_qty_override, q.plan_qty) AS meal_qty
         FROM unnest($2::date[]) days(day)
         CROSS JOIN LATERAL (${planQuantities('days.day', '$1')}) q
         LEFT JOIN daily_deliveries dd ON dd.client_id = $1 AND dd.date = days.day AND dd.meal_type = q.meal_type
         WHERE dd.status IS NULL OR dd.status IN ('pending', 'assigned')`,
        [session.id, dates]
      );
      return NextResponse.json({ success: true, data: result.rows });
    }
    const [result, partialRes] = await Promise.all([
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
    ]);
    return NextResponse.json({ success: true, data: result.rows, partialSkips: partialRes.rows });
  } catch (err) {
    console.error('[client/skip-requests GET]', err);
    return NextResponse.json({ success: false, error: 'Could not load skips.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const { date, meal_type, skip_qty, expected_qty } = await req.json();
  if (!validDay(date) || !['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
    return NextResponse.json({ success: false, error: 'Choose a valid meal and service date.' }, { status: 400 });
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
      `SELECT dd.id, dd.status, dd.client_skip_qty, qty.plan_qty,
              COALESCE(dd.meal_qty_override, qty.plan_qty) AS scheduled
       FROM daily_deliveries dd ${quantityJoin('$2', '$1')}
       WHERE dd.client_id = $1 AND dd.date = $2 AND dd.meal_type = $3 FOR UPDATE OF dd`, args
    );
    if (!dd?.plan_qty) return await fail('No subscription covers this meal on this date.', 400);
    if (!['pending', 'assigned'].includes(dd.status) || dd.client_skip_qty ||
        (expected_qty !== undefined && expected_qty !== dd.scheduled)) {
      return await fail('Your scheduled boxes changed. Check the updated quantity and try again.');
    }
    const existing = await db.query(
      `SELECT id FROM skip_requests WHERE client_id = $1 AND date = $2 AND meal_type = $3 AND status <> 'rejected'`, args
    );
    if (existing.rowCount) return await fail('This meal already has a skip request.');
    const skip = skip_qty === undefined ? dd.scheduled : skip_qty;
    if (!Number.isSafeInteger(skip) || skip < 1 || skip > dd.scheduled) {
      return await fail(`Choose between 1 and ${dd.scheduled} boxes to skip.`, 400);
    }
    const partial = skip < dd.scheduled;
    const result = partial
      ? await db.query(
          `UPDATE daily_deliveries SET meal_qty_override = $1, client_skip_qty = $2 WHERE id = $3 RETURNING *`,
          [dd.scheduled - skip, skip, dd.id]
        )
      : await db.query(
          `INSERT INTO skip_requests (id, client_id, date, meal_type, status, requested_by)
           VALUES ($4, $1, $2, $3, 'pending', $1)
           ON CONFLICT (client_id, date, meal_type) DO UPDATE
             SET status = 'pending', requested_at = NOW(), approved_at = NULL, approved_by = NULL,
                 requested_by = $1, is_admin_initiated = false
             WHERE skip_requests.status = 'rejected'
           RETURNING *`, [...args, 'skip_' + randomUUID()]
        );
    if (!result.rowCount) return await fail('This meal already has a skip request.');
    await db.query('COMMIT');
    return NextResponse.json({ success: true, partial, data: result.rows[0] }, { status: partial ? 200 : 201 });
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
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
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
