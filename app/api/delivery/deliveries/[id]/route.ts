import { boxReturn } from '@/lib/boxReturns';
import { quantityColumns, quantityJoin } from '@/lib/deliveryQuantity';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse, BoxReturnStatus } from '@/types';

const VALID_BOX_STATUSES: BoxReturnStatus[] = ['returned', 'not_returned', 'pending'];

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'delivery_person') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const rider = await pool.query(`SELECT 1 FROM users WHERE id=$1 AND role='delivery_person' AND is_active=true`, [session.id]);
    if (!rider.rowCount) return NextResponse.json<ApiResponse>({ success: false, error: 'Account is inactive.' }, { status: 401 });

    const { id } = await params;
    const { status, delivery_note, box_return_status, returned_qty, expected_qty, expected_override } = (await req.json()) as {
      returned_qty?: number;
      expected_qty?: number;
      expected_override?: number | null;
      status?: 'delivered' | 'not_available' | 'assigned';
      delivery_note?: string;
      box_return_status?: BoxReturnStatus;
    };

    if (status && !['delivered', 'not_available', 'assigned'].includes(status)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid status' }, { status: 400 });
    }
    if (box_return_status && !VALID_BOX_STATUSES.includes(box_return_status)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid box_return_status' }, { status: 400 });
    }
    if (!status && !box_return_status) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Nothing to update' }, { status: 400 });
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const { rows: [row] } = await db.query(
        `SELECT dd.*, ${quantityColumns} FROM daily_deliveries dd
         ${quantityJoin('dd.date', 'dd.client_id')}
         WHERE dd.id = $1 AND (dd.delivery_person_id = $2 OR ($3 AND EXISTS (
           SELECT 1 FROM daily_deliveries cur WHERE cur.client_id = dd.client_id
           AND cur.delivery_person_id = $2 AND cur.date >= dd.date AND cur.status <> 'skipped'
         ))) FOR UPDATE OF dd`,
        [id, session.id, !status]
      );
      const valid = row && (status === 'assigned' ? ['delivered', 'not_available'].includes(row.status)
        : row.status === (status ? 'assigned' : 'delivered'));
      if (!valid || (expected_override !== undefined && row.meal_qty_override !== expected_override)
          || (expected_qty !== undefined && row.meal_qty !== expected_qty)) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Delivery changed. Refresh and try again.' }, { status: 409 });
      }
      if (status === 'delivered' || status === 'not_available') {
        const pending = await db.query(`SELECT 1 FROM plan_skip_requests WHERE client_id=$1 AND date=$2 AND meal_type=$3 AND status='pending'
          UNION ALL SELECT 1 FROM skip_requests WHERE client_id=$1 AND date=$2 AND meal_type=$3 AND status='pending' LIMIT 1`,
          [row.client_id, row.date, row.meal_type]);
        if (pending.rowCount) {
          await db.query('ROLLBACK');
          return NextResponse.json({ success: false, error: 'The admin must review the pending skip request before this delivery can be completed.' }, { status: 409 });
        }
      }
      const delivering = status === 'delivered';
      const boxes = boxReturn(box_return_status || 'pending', row.meal_qty, returned_qty);
      if (!boxes) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Invalid number of boxes returned.' }, { status: 400 });
      }
      const result = await db.query(
        `UPDATE daily_deliveries
         SET status = COALESCE($2, status),
             delivery_note = COALESCE($3, delivery_note),
             delivered_at = CASE WHEN $2 = 'delivered' THEN NOW() WHEN $2 IS NULL THEN delivered_at END,
             delivered_qty = CASE WHEN $2 = 'delivered' THEN $4::int WHEN $2 IS NULL THEN delivered_qty END,
             box_return_status = $5, returned_qty = $6, box_return_updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id, status ?? null, delivery_note ?? null, row.meal_qty,
         status && !delivering ? 'pending' : boxes.status, status && !delivering ? null : boxes.returned]
      );
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally {
      db.release();
    }
  } catch (err) {
    console.error('[delivery/deliveries/[id]]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
