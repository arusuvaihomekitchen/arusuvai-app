import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { countServiceDays, todayIST as getTodayIST, getCurrentActiveSubscriptions, getMealEffectiveEnd, getMealPlanQuantity, isMealPlanCurrent, summarizeMealPlans } from '@/lib/dateUtils';
import type { ApiResponse, Subscription } from '@/types';

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const [result, countsRes] = await Promise.all([
      pool.query(
        `SELECT * FROM subscriptions
         WHERE client_id = $1
         ORDER BY (status = 'active') DESC, end_date DESC, created_at DESC`,
        [session.id]
      ),
      pool.query(
        `SELECT meal_type, date, 1::int AS count, NULL::varchar AS subscription_id, NULL::integer AS skip_qty
         FROM skip_requests WHERE client_id = $1 AND status = 'approved'
         UNION ALL
         SELECT meal_type, date, 1::int, subscription_id, skip_qty
         FROM plan_skip_requests WHERE client_id = $1 AND status = 'approved'`,
        [session.id]
      ),
    ]);

    if (result.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: true, data: null });
    }

    const todayIST = getTodayIST();
    const allSubs = result.rows as Subscription[];
    const currentSubs = getCurrentActiveSubscriptions(allSubs, countsRes.rows, todayIST);
    const mealSummaries = summarizeMealPlans(allSubs, countsRes.rows, todayIST);
    const activeSubs = currentSubs;
    const upcoming = allSubs.filter(s => s.status === 'active' && s.start_date > todayIST)
      .sort((a, b) => a.start_date.localeCompare(b.start_date));
    const primarySub = currentSubs[0] || upcoming[0] || allSubs[0];

    const hasLunch = ['active', 'not_started'].includes(mealSummaries.Lunch.status);
    const hasDinner = ['active', 'not_started'].includes(mealSummaries.Dinner.status);
    const hasBfast = ['active', 'not_started'].includes(mealSummaries.Breakfast.status);

    const earliestStart = currentSubs.length > 0
      ? currentSubs.reduce((min, s) => s.start_date < min ? s.start_date : min, primarySub.start_date)
      : primarySub.start_date;
    const latestEnd = currentSubs.length > 0
      ? currentSubs.reduce((max, s) => s.end_date > max ? s.end_date : max, primarySub.end_date)
      : primarySub.end_date;

    // Sum only current active subscriptions (deduplicated by ID), never ended historical plans
    const uniqueCurrentSubs = currentSubs.filter((s, idx, arr) => arr.findIndex(x => x.id === s.id) === idx);
    const totalAmount = uniqueCurrentSubs.length > 0
      ? uniqueCurrentSubs.reduce((sum, s) => sum + Number(s.amount), 0)
      : Number(primarySub.amount);

    const lunchSub = activeSubs.find(s => isMealPlanCurrent(s, 'Lunch', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_lunch) || null;
    const dinnerSub = activeSubs.find(s => isMealPlanCurrent(s, 'Dinner', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_dinner) || null;
    const bfastSub = activeSubs.find(s => isMealPlanCurrent(s, 'Breakfast', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_breakfast) || null;

    const subQty = (meal: 'Breakfast' | 'Lunch' | 'Dinner', fallbackSub: Subscription | null) => {
      const col = meal === 'Breakfast' ? 'breakfast_qty' : meal === 'Lunch' ? 'lunch_qty' : 'dinner_qty';
      const flag = meal === 'Breakfast' ? 'subscribe_breakfast' : meal === 'Lunch' ? 'subscribe_lunch' : 'subscribe_dinner';
      const matching = uniqueCurrentSubs.filter((s) => s[flag] && isMealPlanCurrent(s, meal, countsRes.rows, todayIST));
      if (matching.length > 0) {
        return matching.reduce((sum, s) => sum + getMealPlanQuantity(s, meal, countsRes.rows, todayIST), 0);
      }
      return Number(fallbackSub?.[col] ?? 1) || 1;
    };

    const sub: Subscription = {
      ...primarySub,
      amount: totalAmount,
      start_date: earliestStart,
      end_date: latestEnd,
      subscribe_lunch: hasLunch,
      subscribe_dinner: hasDinner,
      subscribe_breakfast: hasBfast,
      breakfast_qty: subQty('Breakfast', bfastSub),
      lunch_qty: subQty('Lunch', lunchSub),
      dinner_qty: subQty('Dinner', dinnerSub),
    };

    const skipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };
    const remainingSkipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };

    if (allSubs.length > 0) {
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

    const status = currentSubs.length ? 'active' : upcoming.length ? 'not_started' : 'expired';

    const totalServiceDays = countServiceDays(new Date(sub.start_date), new Date(sub.end_date));
    const remainingServiceDays = Math.max(0, ...Object.values(mealSummaries).map(summary => {
      if (!summary.start || !summary.end || !['active', 'not_started'].includes(summary.status)) return 0;
      const from = summary.start > todayIST ? summary.start : todayIST;
      if (summary.end < from) return 0;
      return Math.max(0, countServiceDays(new Date(`${from}T12:00:00`), new Date(`${summary.end}T12:00:00`)) - summary.remainingSkips);
    }));

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        ...sub,
        status,
        calendar_end: allSubs.filter(s => s.status === 'active').flatMap(s =>
          (['Breakfast', 'Lunch', 'Dinner'] as const).map(meal => getMealEffectiveEnd(s, meal, countsRes.rows)).filter((end): end is string => !!end)
        ).sort().at(-1) || latestEnd,
        meal_summaries: mealSummaries,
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
