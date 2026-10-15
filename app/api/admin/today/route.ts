import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { todayIST, addServiceDays } from '@/lib/dateUtils';
import type { ApiResponse } from '@/types';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') ?? todayIST();

    const dayOfWeek = new Date(date).getDay();
    if (dayOfWeek === 0) {
      // Sunday is a holiday, no deliveries
      return NextResponse.json<ApiResponse>({ success: true, data: [] });
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');

      // Get all active clients with their active subscriptions per meal starting on or before this date
      const clients = await db.query(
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
        [date]
      );

      // Fetch skip counts for these clients to adjust end_date per meal
      const skipCounts = await db.query(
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
        [date]
      );

      const skipsMap = new Map<string, number>();
      for (const row of skipCounts.rows) {
        skipsMap.set(`${row.client_id}-${row.meal_type}`, parseInt(row.skips, 10));
      }

      // Fetch all approved skips for this date
      const skipsRes = await db.query(
        `SELECT id, client_id, meal_type FROM skip_requests
         WHERE date = $1 AND status = 'approved'`,
        [date]
      );
      const approvedSkips = new Map<string, string>(); // key: \`\${client_id}-\${meal_type}\`, value: skip_id
      for (const row of skipsRes.rows) {
        approvedSkips.set(`${row.client_id}-${row.meal_type}`, row.id);
      }

      // Determine active pairs for this date
      const activePairs: { client_id: string; meal_type: string; skipId: string | null }[] = [];
      for (const c of clients.rows) {
        const checkMeal = (meal: string, subscribed: boolean, endStr: string | null) => {
          if (subscribed && endStr) {
            const baseEnd = new Date(endStr);
            const skips = skipsMap.get(`${c.id}-${meal}`) || 0;
            const adjustedEnd = addServiceDays(baseEnd, skips);
            if (new Date(date) <= adjustedEnd) {
              const skipId = approvedSkips.get(`${c.id}-${meal}`) || null;
              activePairs.push({ client_id: c.id, meal_type: meal, skipId });
            }
          }
        };

        checkMeal('Breakfast', c.subscribe_breakfast === true, c.bfast_end);
        checkMeal('Lunch', c.subscribe_lunch === true, c.lunch_end);
        checkMeal('Dinner', c.subscribe_dinner === true, c.dinner_end);
      }

      // 1. Insert missing active deliveries in batch
      const insertValues: any[] = [];
      let placeholderIdx = 1;
      const insertParts: string[] = [];

      for (const pair of activePairs) {
        const status = pair.skipId ? 'skipped' : 'pending';
        const deliveryId = `del_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

        insertParts.push(`($${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++})`);
        insertValues.push(deliveryId, pair.client_id, date, pair.meal_type, status, pair.skipId);
      }

      if (insertParts.length > 0) {
        const insertQuery = `
          INSERT INTO daily_deliveries (id, client_id, date, meal_type, status, skip_request_id)
          VALUES ${insertParts.join(', ')}
          ON CONFLICT (client_id, date, meal_type) DO NOTHING
        `;
        await db.query(insertQuery, insertValues);
      }

      // 2. Remove invalid deliveries in batch
      const activeKeys = new Set<string>();
      for (const pair of activePairs) {
        activeKeys.add(`${pair.client_id}-${pair.meal_type}`);
      }

      const existing = await db.query(
        `SELECT id, client_id, meal_type FROM daily_deliveries
         WHERE date = $1 AND status IN ('pending', 'assigned', 'skipped')`,
        [date]
      );

      const idsToDelete: string[] = [];
      for (const row of existing.rows) {
        const key = `${row.client_id}-${row.meal_type}`;
        if (!activeKeys.has(key)) {
          idsToDelete.push(row.id);
        }
      }

      if (idsToDelete.length > 0) {
        await db.query(
          `DELETE FROM daily_deliveries WHERE id = ANY($1)`,
          [idsToDelete]
        );
      }

      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }

    // Now query and return the list
    const deliveries = await pool.query(
      `SELECT dd.*,
              u.name as client_name,
              u.phone_number,
              u.location,
              u.pincode,
              u.gmap_link,
              u.diet_preference,
              u.delivery_note as delivery_note_client,
              dp.name as delivery_person_name,
              sr.status as skip_status,
              sr.id as skip_req_id
       FROM daily_deliveries dd
       JOIN users u ON u.id = dd.client_id
       LEFT JOIN users dp ON dp.id = dd.delivery_person_id
       LEFT JOIN skip_requests sr ON sr.client_id = dd.client_id
         AND sr.date = dd.date AND sr.meal_type = dd.meal_type AND sr.status = 'pending'
       WHERE dd.date = $1
       ORDER BY u.location, u.name, dd.meal_type`,
      [date]
    );

    return NextResponse.json<ApiResponse>({ success: true, data: deliveries.rows });
  } catch (err) {
    console.error('[admin/today GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
