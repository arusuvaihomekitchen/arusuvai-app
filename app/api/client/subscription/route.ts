import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { countServiceDays, serviceDaysRemaining, addServiceDays } from '@/lib/dateUtils';
import type { ApiResponse, Subscription } from '@/types';

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const result = await pool.query(
      `SELECT * FROM subscriptions
       WHERE client_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [session.id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: true, data: null });
    }

    const sub = result.rows[0] as Subscription;

    const skipsResult = await pool.query(
      `SELECT meal_type, COUNT(*) as count 
       FROM skip_requests 
       WHERE client_id = $1 AND status = 'approved' 
       GROUP BY meal_type`,
      [session.id]
    );

    const skipCounts = skipsResult.rows.map(r => ({
      meal_type: r.meal_type,
      count: parseInt(r.count, 10)
    }));

    let maxEndDate = new Date(sub.end_date);
    if (sub.subscribe_breakfast) {
      const skips = skipCounts.find(s => s.meal_type === 'Breakfast')?.count || 0;
      const end = addServiceDays(sub.end_date, skips);
      if (end > maxEndDate) maxEndDate = end;
    }
    if (sub.subscribe_lunch) {
      const skips = skipCounts.find(s => s.meal_type === 'Lunch')?.count || 0;
      const end = addServiceDays(sub.end_date, skips);
      if (end > maxEndDate) maxEndDate = end;
    }
    if (sub.subscribe_dinner) {
      const skips = skipCounts.find(s => s.meal_type === 'Dinner')?.count || 0;
      const end = addServiceDays(sub.end_date, skips);
      if (end > maxEndDate) maxEndDate = end;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(sub.start_date);
    let status = 'active';
    if (today < start) status = 'not_started';
    else if (today > maxEndDate) status = 'expired';

    const totalServiceDays = countServiceDays(new Date(sub.start_date), new Date(sub.end_date));
    const remainingServiceDays = serviceDaysRemaining(maxEndDate);

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        ...sub,
        status,
        total_service_days: totalServiceDays,
        remaining_service_days: remainingServiceDays,
        skipCounts,
      },
    });
  } catch (err) {
    console.error('[client/subscription]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
