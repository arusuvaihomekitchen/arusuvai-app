import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { adjustDelivery } from '@/lib/adjustDelivery';
import { getSession } from '@/lib/session';
import { planSchedule } from '@/lib/deliveryQuantity';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (session?.role !== 'admin') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const client = req.nextUrl.searchParams.get('client_id');
  const date = req.nextUrl.searchParams.get('date');
  const meal = req.nextUrl.searchParams.get('meal_type');
  if (!client || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date || !['Breakfast','Lunch','Dinner'].includes(meal || '')) {
    return NextResponse.json({ success: false, error: 'Choose a client, date and meal.' }, { status: 400 });
  }
  try {
    const result = await pool.query(`SELECT q.*, (SELECT COUNT(*)::int + 1 FROM subscriptions earlier
        WHERE earlier.client_id=s.client_id AND (earlier.created_at,earlier.id)<(s.created_at,s.id)) AS plan_number
      FROM (${planSchedule('$2', '$1')}) q JOIN subscriptions s ON s.id=q.subscription_id
      LEFT JOIN plan_skip_requests ps ON ps.subscription_id=q.subscription_id AND ps.date=$2
        AND ps.meal_type=q.meal_type AND ps.status IN ('pending','approved')
      WHERE q.meal_type=$3 AND ps.id IS NULL ORDER BY q.start_date,q.subscription_id`, [client, date, meal]);
    return NextResponse.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('[admin/plan-skip-requests GET]', error);
    return NextResponse.json({ success: false, error: 'Could not load plans.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (session?.role !== 'admin') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const { client_id, date, meal_type, subscription_id, skip_qty, expected_qty, expected_plan_qty } = await req.json();
  if (typeof client_id !== 'string' || typeof subscription_id !== 'string' || typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      !['Breakfast','Lunch','Dinner'].includes(meal_type) ||
      !Number.isSafeInteger(skip_qty) || skip_qty < 1 || !Number.isSafeInteger(expected_qty) || !Number.isSafeInteger(expected_plan_qty)) {
    return NextResponse.json({ success: false, error: 'Choose a plan and number of boxes.' }, { status: 400 });
  }
  return adjustDelivery({ client_id, date, meal_type, subscription_id, skip_qty, expected_qty, expected_plan_qty }, session.id);
}
