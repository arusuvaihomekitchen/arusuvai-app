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

    const lunchSub = activeSubs.find(s => s.subscribe_lunch) || null;
    const dinnerSub = activeSubs.find(s => s.subscribe_dinner) || null;
    const bfastSub = activeSubs.find(s => s.subscribe_breakfast) || null;

    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const skipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };
    const remainingSkipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };

    if (allSubs.length > 0) {
      const countsRes = await pool.query(
        `SELECT meal_type, date, COUNT(*) as count 
         FROM skip_requests 
         WHERE client_id = $1 AND status = 'approved' 
         GROUP BY meal_type, date`,
        [session.id]
      );
      for (const r of countsRes.rows) {
        const meal = r.meal_type;
        const start = meal === 'Lunch' ? (lunchSub?.start_date || primarySub.start_date)
                    : meal === 'Dinner' ? (dinnerSub?.start_date || primarySub.start_date)
                    : (bfastSub?.start_date || primarySub.start_date);
        const rDateStr = typeof r.date === 'string' ? r.date.slice(0, 10) : new Date(r.date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const startStr = typeof start === 'string' ? start.slice(0, 10) : new Date(start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        if (rDateStr >= startStr) {
          skipsByMeal[meal] = (skipsByMeal[meal] || 0) + parseInt(r.count, 10);
          if (rDateStr >= todayIST) {
            remainingSkipsByMeal[meal] = (remainingSkipsByMeal[meal] || 0) + parseInt(r.count, 10);
          }
        }
      }
    }

    const skipCounts = Object.entries(skipsByMeal).map(([meal_type, count]) => ({ meal_type, count }));
    const remainingSkipCounts = Object.entries(remainingSkipsByMeal).map(([meal_type, count]) => ({ meal_type, count }));

    let maxEndDate = new Date(sub.end_date);
    if (sub.subscribe_breakfast) {
      const skips = skipsByMeal['Breakfast'] || 0;
      const end = addServiceDays(sub.end_date, skips);
      if (end > maxEndDate) maxEndDate = end;
    }
    if (sub.subscribe_lunch) {
      const skips = skipsByMeal['Lunch'] || 0;
      const end = addServiceDays(sub.end_date, skips);
      if (end > maxEndDate) maxEndDate = end;
    }
    if (sub.subscribe_dinner) {
      const skips = skipsByMeal['Dinner'] || 0;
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
    const calDaysRemaining = serviceDaysRemaining(maxEndDate);
    const maxRemSkips = Math.max(
      sub.subscribe_breakfast ? (remainingSkipsByMeal['Breakfast'] || 0) : 0,
      sub.subscribe_lunch ? (remainingSkipsByMeal['Lunch'] || 0) : 0,
      sub.subscribe_dinner ? (remainingSkipsByMeal['Dinner'] || 0) : 0
    );
    const remainingServiceDays = Math.max(0, calDaysRemaining - maxRemSkips);

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        ...sub,
        status,
        total_service_days: totalServiceDays,
        remaining_service_days: remainingServiceDays,
        skipCounts,
        remainingSkipCounts,
        subscriptions: allSubs,
        lunch_sub: lunchSub,
        dinner_sub: dinnerSub,
        breakfast_sub: bfastSub,
      },
    });
  } catch (err) {
    console.error('[client/subscription]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
