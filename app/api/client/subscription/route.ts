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
       ORDER BY (status = 'active') DESC, created_at DESC`,
      [session.id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: true, data: null });
    }

    const allSubs = result.rows as Subscription[];
    const activeSubs = allSubs.filter(s => s.status === 'active');
    const primarySub = activeSubs[0] || allSubs[0];

    const hasLunch = activeSubs.length > 0 ? activeSubs.some(s => s.subscribe_lunch) : primarySub.subscribe_lunch;
    const hasDinner = activeSubs.length > 0 ? activeSubs.some(s => s.subscribe_dinner) : primarySub.subscribe_dinner;
    const hasBfast = activeSubs.length > 0 ? activeSubs.some(s => s.subscribe_breakfast) : primarySub.subscribe_breakfast;

    const earliestStart = activeSubs.reduce((min, s) => s.start_date < min ? s.start_date : min, primarySub.start_date);
    const latestEnd = activeSubs.reduce((max, s) => s.end_date > max ? s.end_date : max, primarySub.end_date);

    // Sum amount (handling if same sub row)
    const uniqueSubIds = new Set(activeSubs.map(s => s.id));
    const totalAmount = uniqueSubIds.size > 0
      ? activeSubs.filter((s, idx, arr) => arr.findIndex(x => x.id === s.id) === idx).reduce((sum, s) => sum + Number(s.amount), 0)
      : Number(primarySub.amount);

    const sub: Subscription = {
      ...primarySub,
      amount: totalAmount,
      start_date: earliestStart,
      end_date: latestEnd,
      subscribe_lunch: hasLunch,
      subscribe_dinner: hasDinner,
      subscribe_breakfast: hasBfast,
    };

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
        subscriptions: allSubs,
        lunch_sub: activeSubs.find(s => s.subscribe_lunch) || null,
        dinner_sub: activeSubs.find(s => s.subscribe_dinner) || null,
        breakfast_sub: activeSubs.find(s => s.subscribe_breakfast) || null,
      },
    });
  } catch (err) {
    console.error('[client/subscription]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
