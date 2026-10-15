import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { todayIST, addServiceDays } from '@/lib/dateUtils';
import type { ApiResponse } from '@/types';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { searchParams } = new URL(req.url);
    const today = body.date || searchParams.get('date') || todayIST();

    const dayOfWeek = new Date(today).getDay();
    if (dayOfWeek === 0) {
      // Sunday is a holiday, no deliveries
      return NextResponse.json<ApiResponse>({ success: true, data: [] });
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      // 1. Get all active clients with valid subscription per meal for today
      const clients = await client.query(
        `SELECT
           u.id, u.name,
           sl.start_date as lunch_start, sl.end_date as lunch_end, (sl.id IS NOT NULL) as subscribe_lunch,
           sd.start_date as dinner_start, sd.end_date as dinner_end, (sd.id IS NOT NULL) as subscribe_dinner,
           sb.start_date as bfast_start, sb.end_date as bfast_end, (sb.id IS NOT NULL) as subscribe_breakfast
         FROM users u
         LEFT JOIN LATERAL (
           SELECT * FROM subscriptions
           WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_lunch = true
           ORDER BY created_at DESC LIMIT 1
         ) sl ON true
         LEFT JOIN LATERAL (
           SELECT * FROM subscriptions
           WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_dinner = true
           ORDER BY created_at DESC LIMIT 1
         ) sd ON true
         LEFT JOIN LATERAL (
           SELECT * FROM subscriptions
           WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_breakfast = true
           ORDER BY created_at DESC LIMIT 1
         ) sb ON true
         WHERE u.role = 'client'
           AND u.is_active = true
           AND (sl.id IS NOT NULL OR sd.id IS NOT NULL OR sb.id IS NOT NULL)`,
         [today]
      );

      // Fetch skip counts for these clients to adjust end_date per meal
      const skipCounts = await client.query(
        `SELECT sr.client_id, sr.meal_type, COUNT(*) as skips
         FROM skip_requests sr
         JOIN LATERAL (
           SELECT start_date FROM subscriptions
           WHERE client_id = sr.client_id AND start_date <= $1 AND status = 'active'
             AND (
               (sr.meal_type = 'Lunch' AND subscribe_lunch = true) OR
               (sr.meal_type = 'Dinner' AND subscribe_dinner = true) OR
               (sr.meal_type = 'Breakfast' AND subscribe_breakfast = true)
             )
           ORDER BY created_at DESC LIMIT 1
         ) s ON true
         WHERE sr.status = 'approved' AND sr.date >= s.start_date
         GROUP BY sr.client_id, sr.meal_type`,
        [today]
      );

      const skipsMap = new Map<string, number>();
      for (const row of skipCounts.rows) {
        skipsMap.set(`${row.client_id}-${row.meal_type}`, parseInt(row.skips, 10));
      }

      // Create set of active client_id + meal_type pairs
      const activePairs: { client_id: string; meal_type: string }[] = [];
      for (const c of clients.rows) {
        const checkMeal = (meal: string, subscribed: boolean, endStr: string | null) => {
          if (subscribed && endStr) {
            const baseEnd = new Date(endStr);
            const skips = skipsMap.get(`${c.id}-${meal}`) || 0;
            const adjustedEnd = addServiceDays(baseEnd, skips);
            if (new Date(today) <= adjustedEnd) {
              activePairs.push({ client_id: c.id, meal_type: meal });
            }
          }
        };

        checkMeal('Breakfast', c.subscribe_breakfast === true, c.bfast_end);
        checkMeal('Lunch', c.subscribe_lunch === true, c.lunch_end);
        checkMeal('Dinner', c.subscribe_dinner === true, c.dinner_end);
      }

      // 2. Insert missing active deliveries
      for (const pair of activePairs) {
        // Check for approved skip
        const skip = await client.query(
          `SELECT id FROM skip_requests
           WHERE client_id = $1 AND date = $2 AND meal_type = $3 AND status = 'approved'`,
          [pair.client_id, today, pair.meal_type]
        );

        const status = skip.rows.length > 0 ? 'skipped' : 'pending';
        const skipId = skip.rows[0]?.id ?? null;
        const id = `del_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

        await client.query(
          `INSERT INTO daily_deliveries
             (id, client_id, date, meal_type, status, skip_request_id)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (client_id, date, meal_type) DO NOTHING`,
          [id, pair.client_id, today, pair.meal_type, status, skipId]
        );
      }

      // 3. Remove invalid deliveries (if they are pending, assigned, or skipped, but no longer active/subscribed)
      const existing = await client.query(
        `SELECT id, client_id, meal_type FROM daily_deliveries
         WHERE date = $1 AND status IN ('pending', 'assigned', 'skipped')`,
        [today]
      );

      for (const row of existing.rows) {
        const stillActive = activePairs.some(
          (p) => p.client_id === row.client_id && p.meal_type === row.meal_type
        );
        if (!stillActive) {
          await client.query(`DELETE FROM daily_deliveries WHERE id = $1`, [row.id]);
        }
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    // Return today's list
    const deliveries = await pool.query(
      `SELECT dd.*,
              u.name as client_name,
              u.phone_number,
              u.location,
              u.pincode,
              u.gmap_link,
              u.delivery_note as delivery_note_client,
              dp.name as delivery_person_name
       FROM daily_deliveries dd
       JOIN users u ON u.id = dd.client_id
       LEFT JOIN users dp ON dp.id = dd.delivery_person_id
       WHERE dd.date = $1
       ORDER BY u.location, u.name, dd.meal_type`,
      [today]
    );

    return NextResponse.json<ApiResponse>({ success: true, data: deliveries.rows });
  } catch (err) {
    console.error('[admin/generate-today]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
