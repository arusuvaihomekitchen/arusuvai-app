import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { addServiceDays } from '@/lib/dateUtils';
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

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const [result, partialRes] = await Promise.all([
      pool.query(
        `SELECT * FROM skip_requests
         WHERE client_id = $1
         ORDER BY date DESC, requested_at DESC`,
        [session.id]
      ),
      pool.query(
        `SELECT dd.id, dd.date, dd.meal_type, dd.status, dd.meal_qty_override,
                COALESCE(qty.plan_qty, 1)::int AS plan_qty
         FROM daily_deliveries dd
         LEFT JOIN LATERAL (
           SELECT COALESCE(
             SUM(
               CASE dd.meal_type
                 WHEN 'Breakfast' THEN s.breakfast_qty
                 WHEN 'Lunch' THEN s.lunch_qty
                 ELSE s.dinner_qty
               END
             ) FILTER (WHERE s.end_date >= dd.date),
             (array_agg(
               CASE dd.meal_type
                 WHEN 'Breakfast' THEN s.breakfast_qty
                 WHEN 'Lunch' THEN s.lunch_qty
                 ELSE s.dinner_qty
               END
               ORDER BY s.created_at DESC, s.id DESC
             ))[1]
           ) AS plan_qty
           FROM subscriptions s
           WHERE s.client_id = dd.client_id
             AND s.status = 'active'
             AND s.start_date <= dd.date
             AND (
               (dd.meal_type = 'Breakfast' AND s.subscribe_breakfast = true) OR
               (dd.meal_type = 'Lunch' AND s.subscribe_lunch = true) OR
               (dd.meal_type = 'Dinner' AND s.subscribe_dinner = true)
             )
         ) qty ON true
         WHERE dd.client_id = $1
           AND dd.meal_qty_override IS NOT NULL
           AND dd.meal_qty_override < COALESCE(qty.plan_qty, 1)
           AND dd.status <> 'skipped'
         ORDER BY dd.date DESC, dd.meal_type ASC`,
        [session.id]
      ),
    ]);

    return NextResponse.json({
      success: true,
      data: result.rows,
      partialSkips: partialRes.rows,
    });
  } catch (err) {
    console.error('[client/skip-requests GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { date, meal_type, skip_qty } = await req.json();

    if (!date || !meal_type) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'date and meal_type are required' }, { status: 400 });
    }
    if (!['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid meal_type' }, { status: 400 });
    }

    const qtyCol = meal_type === 'Breakfast' ? 'breakfast_qty' : meal_type === 'Lunch' ? 'lunch_qty' : 'dinner_qty';

    // Validate subscription range & box count
    const subRes = await pool.query(
      `SELECT start_date, end_date, ${qtyCol} AS meal_qty
       FROM subscriptions
       WHERE client_id = $1 AND status = 'active'
         AND (
           ($2 = 'Breakfast' AND subscribe_breakfast = true) OR
           ($2 = 'Lunch' AND subscribe_lunch = true) OR
           ($2 = 'Dinner' AND subscribe_dinner = true)
         )
       ORDER BY end_date DESC, created_at DESC, id DESC`,
      [session.id, meal_type]
    );

    if (subRes.rows.length === 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'No active subscription found. You cannot skip meals without an active subscription.' },
        { status: 400 }
      );
    }

    const sub = subRes.rows[0];
    const coveringSubs = subRes.rows.filter((s) => {
      const sStart = typeof s.start_date === 'string' ? s.start_date.slice(0, 10) : new Date(s.start_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const sEnd = typeof s.end_date === 'string' ? s.end_date.slice(0, 10) : new Date(s.end_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      return sStart <= date && sEnd >= date;
    });
    const planQty = coveringSubs.length > 0
      ? coveringSubs.reduce((sum, s) => sum + (Number(s.meal_qty ?? 1) || 1), 0)
      : (Number(sub.meal_qty ?? 1) || 1);

    const requestedSkipQty = skip_qty !== undefined ? Number(skip_qty) : planQty;
    if (!Number.isInteger(requestedSkipQty) || requestedSkipQty < 1 || requestedSkipQty > planQty) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `Choose between 1 and ${planQty} ${planQty === 1 ? 'box' : 'boxes'} to skip.` },
        { status: 400 }
      );
    }
    
    // Calculate the extended end date based on skips
    const skipCountsRes = await pool.query(
      `SELECT COUNT(*) as count 
       FROM skip_requests 
       WHERE client_id = $1 AND meal_type = $2 AND status = 'approved'`,
      [session.id, meal_type]
    );
    const skips = parseInt(skipCountsRes.rows[0].count, 10);
    const baseEnd = new Date(sub.end_date);
    const maxEnd = addServiceDays(baseEnd, skips);
    
    // Parse dates to check range
    // Formatted dates as YYYY-MM-DD to avoid timezone shifting
    const startStr = typeof sub.start_date === 'string' ? sub.start_date.slice(0, 10) : new Date(sub.start_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const endStr = maxEnd.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    
    if (date < startStr || date > endStr) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `Selected date falls outside your active subscription period (${startStr} to ${endStr})` },
        { status: 400 }
      );
    }

    const targetDate = new Date(date + 'T00:00:00');
    if (targetDate.getDay() === 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'Sundays are not service days.' },
        { status: 400 }
      );
    }

    const cutoffErr = checkClientCutoff(date, meal_type);
    if (cutoffErr) {
      return NextResponse.json<ApiResponse>({ success: false, error: cutoffErr }, { status: 400 });
    }

    // Check if a full skip request already exists
    const existing = await pool.query(
      `SELECT id, status FROM skip_requests
       WHERE client_id = $1 AND date = $2 AND meal_type = $3`,
      [session.id, date, meal_type]
    );

    if (existing.rows.length > 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `Skip already exists with status: ${existing.rows[0].status}` },
        { status: 409 }
      );
    }

    // Partial box skip (e.g., 1 of 2 Dinners): updates daily delivery override directly without extending subscription
    if (requestedSkipQty < planQty) {
      const nextQty = planQty - requestedSkipQty;
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const ddRes = await db.query(
          `SELECT id, status, meal_qty_override
           FROM daily_deliveries
           WHERE client_id = $1 AND date = $2 AND meal_type = $3
           FOR UPDATE`,
          [session.id, date, meal_type]
        );
        let updatedRow;
        if (ddRes.rows.length > 0) {
          const dd = ddRes.rows[0];
          if (!['pending', 'assigned'].includes(dd.status)) {
            await db.query('ROLLBACK');
            return NextResponse.json<ApiResponse>(
              { success: false, error: 'This delivery has already been completed or skipped.' },
              { status: 409 }
            );
          }
          const upd = await db.query(
            `UPDATE daily_deliveries SET meal_qty_override = $1 WHERE id = $2 RETURNING *`,
            [nextQty, dd.id]
          );
          updatedRow = upd.rows[0];
        } else {
          const selRes = await db.query(
            `SELECT meal_choice, is_admin_override FROM client_meal_selections WHERE client_id = $1 AND date = $2 AND meal_type = $3`,
            [session.id, date, meal_type]
          );
          const sel = selRes.rows[0];
          const delId = `del_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
          const ins = await db.query(
            `INSERT INTO daily_deliveries
               (id, client_id, date, meal_type, status, meal_qty_override, meal_choice, meal_choice_overridden_by_admin)
             VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7)
             RETURNING *`,
            [delId, session.id, date, meal_type, nextQty, sel?.meal_choice || 'default', Boolean(sel?.is_admin_override)]
          );
          updatedRow = ins.rows[0];
        }
        await db.query('COMMIT');
        return NextResponse.json({
          success: true,
          partial: true,
          data: { ...updatedRow, plan_qty: planQty, skipped_qty: requestedSkipQty },
        });
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      } finally {
        db.release();
      }
    }

    const id = `skip_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const result = await pool.query(
      `INSERT INTO skip_requests (id, client_id, date, meal_type, status, requested_by)
       VALUES ($1, $2, $3, $4, 'pending', $5)
       RETURNING *`,
      [id, session.id, date, meal_type, session.id]
    );

    return NextResponse.json({ success: true, partial: false, data: result.rows[0] }, { status: 201 });
  } catch (err) {
    console.error('[client/skip-requests POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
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
        `SELECT id, date, meal_type, status, meal_qty_override
         FROM daily_deliveries
         WHERE id = $1 AND client_id = $2
         FOR UPDATE`,
        [deliveryId, session.id]
      );
      const dd = ddRes.rows[0];
      if (!dd || dd.meal_qty_override == null) {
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

      await db.query(`UPDATE daily_deliveries SET meal_qty_override = NULL WHERE id = $1`, [deliveryId]);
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
