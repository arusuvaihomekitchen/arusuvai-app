import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const body = await req.json();
    const { date, meal_type } = body;

    if (!date || !meal_type) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'date and meal_type are required' }, { status: 400 });
    }

    // Lock and skip only outstanding deliveries, in one atomic round trip.
    const result = await pool.query(
      `WITH targets AS (
         SELECT id, client_id FROM daily_deliveries
         WHERE date = $1 AND meal_type = $2 AND status IN ('pending', 'assigned')
         ORDER BY id FOR UPDATE
       ), approved AS (
         INSERT INTO skip_requests (id, client_id, date, meal_type, status, is_admin_initiated, requested_by, approved_by, approved_at)
         SELECT 'skip_' || gen_random_uuid()::text, client_id, $1, $2, 'approved', true, $3, $3, NOW()
         FROM targets
         ON CONFLICT (client_id, date, meal_type) DO UPDATE
           SET status = 'approved', is_admin_initiated = true, approved_by = $3, approved_at = NOW()
         RETURNING id, client_id
       )
       UPDATE daily_deliveries dd
       SET status = 'skipped', meal_qty_override = NULL, client_skip_qty = 0, skip_request_id = approved.id
       FROM targets JOIN approved USING (client_id)
       WHERE dd.id = targets.id`, [date, meal_type, session.id]
    );
    return NextResponse.json<ApiResponse>({ success: true, data: { skippedCount: result.rowCount } });
  } catch (err) {
    console.error('[admin/skip-all POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
