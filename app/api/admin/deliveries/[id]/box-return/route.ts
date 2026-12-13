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
    const { box_return_status } = (await req.json()) as { box_return_status?: BoxReturnStatus };
    if (!box_return_status || !VALID_BOX_STATUSES.includes(box_return_status)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'box_return_status must be returned, not_returned, or pending' },
        { status: 400 }
      );
    }

    const result = await pool.query(
      `UPDATE daily_deliveries
       SET box_return_status = $1, box_return_updated_at = NOW()
       WHERE id = $2
       RETURNING id, box_return_status, box_return_updated_at`,
      [box_return_status, id]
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
