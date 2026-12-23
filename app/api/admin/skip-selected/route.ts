import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse, MealType } from '@/types';

type SkipResult = { client_id: string; status: 'skipped' | 'already_skipped' | 'unavailable' | 'not_found'; reason?: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { delivery_ids, date, meal_type } = body as { delivery_ids?: unknown; date?: string; meal_type?: MealType };
  if (!Array.isArray(delivery_ids) || delivery_ids.length === 0 || !date || !meal_type) {
    return NextResponse.json<ApiResponse>({ success: false, error: 'delivery_ids, date, and meal_type are required' }, { status: 400 });
  }
  if (!['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
    return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid meal type' }, { status: 400 });
  }

  const ids = delivery_ids.filter((id): id is string => typeof id === 'string');
  const db = await pool.connect();
  const results: SkipResult[] = [];
  try {
    await db.query('BEGIN');
    const rows = await db.query(
      `SELECT id, client_id, status, skip_request_id
       FROM daily_deliveries
       WHERE id = ANY($1) AND date = $2 AND meal_type = $3
       FOR UPDATE`,
      [ids, date, meal_type]
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));

    for (const deliveryId of ids) {
      const delivery = byId.get(deliveryId);
      if (!delivery) {
        results.push({ client_id: deliveryId, status: 'not_found', reason: 'Delivery was not found for this date and meal.' });
        continue;
      }
      if (delivery.status === 'skipped' || delivery.skip_request_id) {
        results.push({ client_id: delivery.client_id, status: 'already_skipped' });
        continue;
      }
      if (['delivered', 'not_available'].includes(delivery.status)) {
        results.push({ client_id: delivery.client_id, status: 'unavailable', reason: `Delivery is already ${delivery.status.replace('_', ' ')}.` });
        continue;
      }
      const planRequest = await db.query(`SELECT 1 FROM plan_skip_requests WHERE client_id=$1 AND date=$2 AND meal_type=$3
        AND status IN ('pending','approved') LIMIT 1`, [delivery.client_id, date, meal_type]);
      if (planRequest.rowCount) {
        results.push({ client_id: delivery.client_id, status: 'unavailable', reason: 'A plan-specific skip already exists.' });
        continue;
      }

      const skipId = `skip_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const skip = await db.query(
        `INSERT INTO skip_requests (id, client_id, date, meal_type, status, is_admin_initiated, requested_by, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, 'approved', true, $5, $5, NOW())
         ON CONFLICT (client_id, date, meal_type) DO UPDATE SET status = 'approved', approved_by = $5, approved_at = NOW()
         RETURNING id`,
        [skipId, delivery.client_id, date, meal_type, session.id]
      );
      await db.query(
        `UPDATE daily_deliveries SET status = 'skipped', meal_qty_override = NULL, client_skip_qty = 0, skip_request_id = $1 WHERE id = $2`,
        [skip.rows[0].id, delivery.id]
      );
      results.push({ client_id: delivery.client_id, status: 'skipped' });
    }

    await db.query('COMMIT');
    return NextResponse.json<ApiResponse>({ success: true, data: {
      results,
      skipped: results.filter((r) => r.status === 'skipped').length,
      alreadySkipped: results.filter((r) => r.status === 'already_skipped').length,
      unavailable: results.filter((r) => r.status === 'unavailable').length,
      notFound: results.filter((r) => r.status === 'not_found').length,
    } });
  } catch (err) {
    await db.query('ROLLBACK');
    console.error('[admin/skip-selected POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Could not bulk skip selected deliveries' }, { status: 500 });
  } finally {
    db.release();
  }
}
