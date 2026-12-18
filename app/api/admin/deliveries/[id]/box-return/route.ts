import { deliveredBoxes } from '@/lib/deliveryQuantity';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse, BoxReturnStatus } from '@/types';

const VALID_BOX_STATUSES: BoxReturnStatus[] = ['returned', 'not_returned', 'pending'];

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const { box_return_status, returned_qty } = await req.json();
    if (!box_return_status || !VALID_BOX_STATUSES.includes(box_return_status) ||
        (returned_qty !== undefined && (!Number.isSafeInteger(returned_qty) || returned_qty < 0 || box_return_status !== 'not_returned'))) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'box_return_status must be returned, not_returned, or pending' },
        { status: 400 }
      );
    }

    const result = await pool.query(
      `UPDATE daily_deliveries
       SET box_return_status = CASE WHEN $3::int = ${deliveredBoxes} THEN 'returned' ELSE $1 END,
           returned_qty = CASE WHEN $1 = 'returned' THEN ${deliveredBoxes} ELSE COALESCE($3::int, 0) END,
           box_return_updated_at = NOW()
       WHERE id = $2 AND status = 'delivered' AND COALESCE($3::int, 0) <= ${deliveredBoxes}
       RETURNING id, box_return_status, box_return_updated_at`,
      [box_return_status, id, returned_qty ?? null]
    );

    if (result.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Delivery not found' }, { status: 404 });
    }

    return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('[admin/deliveries/[id]/box-return PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
