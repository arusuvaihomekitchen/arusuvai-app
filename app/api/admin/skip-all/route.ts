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

    const db = await pool.connect();
    try {
    await db.query('BEGIN');
    // Lock first, then check requests in a fresh statement snapshot.
    const locked = await db.query(`SELECT id FROM daily_deliveries
      WHERE date=$1 AND meal_type=$2 AND status IN ('pending','assigned') ORDER BY id FOR UPDATE`, [date, meal_type]);
    const result = await db.query(
      `WITH targets AS (
         SELECT dd.id, dd.client_id FROM daily_deliveries dd
         WHERE dd.id = ANY($4::varchar[]) AND dd.status IN ('pending', 'assigned')
           AND NOT EXISTS (SELECT 1 FROM plan_skip_requests ps WHERE ps.client_id=dd.client_id
             AND ps.date=dd.date AND ps.meal_type=dd.meal_type AND ps.status IN ('pending','approved'))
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
       WHERE dd.id = targets.id`, [date, meal_type, session.id, locked.rows.map(row => row.id)]
    );
    await db.query('COMMIT');
    return NextResponse.json<ApiResponse>({ success: true, data: { skippedCount: result.rowCount, blockedCount: locked.rowCount! - (result.rowCount || 0) } });
    } catch (err) { await db.query('ROLLBACK'); throw err; }
    finally { db.release(); }
  } catch (err) {
    console.error('[admin/skip-all POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
