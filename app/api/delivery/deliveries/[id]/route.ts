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

    const { id } = await params;
    const { status, delivery_note, box_return_status, expected_override } = (await req.json()) as {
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

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (status) {
      setClauses.push(`status = $${idx++}`);
      values.push(status);
      setClauses.push(`delivery_note = COALESCE($${idx++}, delivery_note)`);
      values.push(delivery_note ?? null);
      setClauses.push(`delivered_at = ${status === 'delivered' ? 'NOW()' : 'NULL'}`);
    }
    if (box_return_status) {
      setClauses.push(`box_return_status = $${idx++}`);
      values.push(box_return_status);
      setClauses.push(`box_return_updated_at = NOW()`);
    }

    const idParam = idx++;
    const riderParam = idx++;
    values.push(id, session.id);
    const ownershipClause = !status && box_return_status
      ? `(
           delivery_person_id = $${riderParam}
           OR EXISTS (
             SELECT 1 FROM daily_deliveries cur
             WHERE cur.client_id = daily_deliveries.client_id
               AND cur.delivery_person_id = $${riderParam}
               AND cur.date >= daily_deliveries.date
               AND cur.status NOT IN ('skipped')
           )
         )`
      : `delivery_person_id = $${riderParam}`;

    // A rider may still have the confirmation open when Admin changes the count.
    let quantityGuard = '';
    if (status && expected_override !== undefined) {
      values.push(expected_override);
      quantityGuard = `AND meal_qty_override IS NOT DISTINCT FROM $${idx++}::integer`;
    }
    const result = await pool.query(
      `UPDATE daily_deliveries
       SET ${setClauses.join(', ')}
       WHERE id = $${idParam} AND status <> 'skipped' AND ${ownershipClause} ${quantityGuard}
       RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'Delivery not found or not assigned to you' },
        { status: 404 }
      );
    }

    return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('[delivery/deliveries/[id]]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
