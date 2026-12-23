import { quantityJoin } from '@/lib/deliveryQuantity';
import { todayIST } from '@/lib/dateUtils';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'client') return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const today = todayIST();
    const year = Number(searchParams.get('year') ?? today.slice(0, 4));
    const month = Number(searchParams.get('month') ?? today.slice(5, 7));
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ success: false, error: 'Choose a valid year and month.' }, { status: 400 });
    }

    // Get deliveries for this month
    const deliveries = await pool.query(
      `SELECT dd.*, NULL as delivery_person_name,
              CASE WHEN dd.status = 'skipped' THEN 0
                   WHEN dd.status = 'delivered' THEN COALESCE(dd.delivered_qty, dd.meal_qty_override)
                   WHEN dd.date = $4 THEN GREATEST(0, COALESCE(dd.meal_qty_override, qty.plan_qty, 0) - COALESCE((
                     SELECT SUM(ps.skip_qty)::int FROM plan_skip_requests ps WHERE ps.client_id=dd.client_id
                       AND ps.date=dd.date AND ps.meal_type=dd.meal_type AND ps.status='approved'
                   ), 0))
                   ELSE dd.meal_qty_override END AS meal_qty
       FROM daily_deliveries dd
       ${quantityJoin('$4', '$1')}
       WHERE dd.client_id = $1
         AND EXTRACT(YEAR  FROM dd.date) = $2
         AND EXTRACT(MONTH FROM dd.date) = $3
       ORDER BY dd.date DESC, dd.meal_type`,
      [session.id, year, month, todayIST()]
    );

    // Get payment summary for this month
    const payment = await pool.query(
      `SELECT p.*, s.amount as sub_amount
       FROM payments p
       LEFT JOIN subscriptions s ON p.subscription_id = s.id
       WHERE p.client_id = $1 AND p.year = $2 AND p.month = $3
       LIMIT 1`,
      [session.id, year, month]
    );

    // Get skip requests for this month
    const skips = await pool.query(
      `SELECT * FROM skip_requests
       WHERE client_id = $1
         AND EXTRACT(YEAR  FROM date) = $2
         AND EXTRACT(MONTH FROM date) = $3`,
      [session.id, year, month]
    );

    const planSkips = await pool.query(
      `SELECT ps.*, s.type AS plan_type, s.start_date AS plan_start, s.end_date AS plan_end,
        (SELECT COUNT(*)::int + 1 FROM subscriptions earlier WHERE earlier.client_id=s.client_id
          AND (earlier.created_at,earlier.id)<(s.created_at,s.id)) AS plan_number
       FROM plan_skip_requests ps JOIN subscriptions s ON s.id=ps.subscription_id
       WHERE ps.client_id=$1 AND EXTRACT(YEAR FROM ps.date)=$2 AND EXTRACT(MONTH FROM ps.date)=$3
       ORDER BY ps.date DESC, ps.meal_type, ps.requested_at DESC`, [session.id, year, month]);

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        deliveries: deliveries.rows,
        payment:    payment.rows[0] ?? null,
        skips:      skips.rows,
        plan_skips: planSkips.rows,
      },
    });
  } catch (err) {
    console.error('[client/history]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
