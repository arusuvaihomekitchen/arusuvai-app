import { deliveredBoxes, returnedBoxes } from '@/lib/deliveryQuantity';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const filter = req.nextUrl.searchParams.get('status') || 'unreturned';

    let statusClause = `d.box_return_status IN ('not_returned', 'pending')`;
    if (filter === 'not_returned') statusClause = `d.box_return_status = 'not_returned'`;
    else if (filter === 'pending') statusClause = `d.box_return_status = 'pending'`;
    else if (filter === 'returned') statusClause = `${returnedBoxes} > 0`;
    else if (filter === 'all') statusClause = `1=1`;

    const [rowsRes, countsRes] = await Promise.all([
      pool.query(
        `SELECT
           ${deliveredBoxes} AS boxes, ${returnedBoxes} AS collected, d.id, d.client_id, d.date, d.meal_type, d.status,
           d.box_return_status, d.box_return_updated_at, d.delivered_at,
           u.name AS client_name, u.phone_number, u.location, u.pincode,
           dp.name AS delivery_person_name
         FROM daily_deliveries d
         JOIN users u ON d.client_id = u.id
         LEFT JOIN users dp ON d.delivery_person_id = dp.id
         WHERE d.status = 'delivered'
           AND ${statusClause}
         ORDER BY
           CASE d.box_return_status WHEN 'not_returned' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,
           d.date DESC,
           d.meal_type ASC
         LIMIT 300`
      ),
      pool.query(
        `SELECT
           COALESCE(SUM(${deliveredBoxes} - ${returnedBoxes}) FILTER (WHERE box_return_status = 'not_returned'), 0)::int AS not_returned_count,
           COALESCE(SUM(${deliveredBoxes} - ${returnedBoxes}) FILTER (WHERE box_return_status = 'pending'), 0)::int AS pending_count,
           COALESCE(SUM(${returnedBoxes}), 0)::int AS returned_count
         FROM daily_deliveries
         WHERE status = 'delivered'`
      ),
    ]);

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        rows: rowsRes.rows,
        counts: countsRes.rows[0] || { not_returned_count: 0, pending_count: 0, returned_count: 0 },
      },
    });
  } catch (err) {
    console.error('[admin/box-returns GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
