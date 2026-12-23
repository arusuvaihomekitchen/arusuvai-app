import { usableMapLink, MAP_PIN_ERROR } from '@/lib/mapLocation';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { adjustPaymentCycle } from '@/lib/paymentCycles';
import { getCurrentActiveSubscriptions, summarizeMealPlans, todayIST } from '@/lib/dateUtils';
import type { ApiResponse, Subscription } from '@/types';

export async function GET() {
  try {
    const result = await pool.query(
      `WITH plans AS (
         SELECT DISTINCT ON (s.client_id, m.meal)
                s.client_id, m.meal, s.id, s.start_date, s.end_date, s.status,
                s.amount, s.type, s.subscribe_lunch, s.subscribe_dinner, s.subscribe_breakfast
         FROM subscriptions s
         CROSS JOIN LATERAL (VALUES
           ('latest', true), ('Lunch', s.subscribe_lunch),
           ('Dinner', s.subscribe_dinner), ('Breakfast', s.subscribe_breakfast)
         ) m(meal, enabled)
         WHERE m.enabled
         ORDER BY s.client_id, m.meal,
           (s.status = 'active' AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN s.start_date AND s.end_date) DESC,
           (s.status = 'active' AND s.end_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) DESC,
           (m.meal <> 'latest' AND s.status = 'active') DESC,
           s.end_date DESC, s.created_at DESC, s.id DESC
       )
       SELECT
         u.id, u.name, u.phone_number, u.location, u.pincode, u.gmap_link,
         u.username, u.delivery_note, u.is_active, u.diet_preference, u.diet_schedule,
         COALESCE(sl.id, sd.id, sb.id, s_latest.id) as sub_id,
         CASE
           WHEN sl.id IS NOT NULL AND sd.id IS NOT NULL AND sl.id = sd.id THEN sl.amount
           WHEN sl.id IS NOT NULL OR sd.id IS NOT NULL OR sb.id IS NOT NULL THEN (COALESCE(sl.amount, 0) + COALESCE(sd.amount, 0) + COALESCE(sb.amount, 0))
           ELSE s_latest.amount
         END as sub_amount,
         COALESCE(sl.start_date, sd.start_date, sb.start_date, s_latest.start_date) as start_date,
         GREATEST(sl.end_date, sd.end_date, sb.end_date, s_latest.end_date) as end_date,
         CASE 
           WHEN sl.status = 'active' OR sd.status = 'active' OR sb.status = 'active' OR s_latest.status = 'active' THEN 'active'
           ELSE COALESCE(s_latest.status, 'expired')
         END as sub_status,
         COALESCE(s_latest.type, 'Monthly') as sub_type,
         (sl.id IS NOT NULL OR s_latest.subscribe_lunch = true) as subscribe_lunch,
         (sd.id IS NOT NULL OR s_latest.subscribe_dinner = true) as subscribe_dinner,
         (sb.id IS NOT NULL OR s_latest.subscribe_breakfast = true) as subscribe_breakfast,
         sl.start_date as lunch_start,
         sl.end_date as lunch_end,
         sl.status as lunch_status,
         sd.start_date as dinner_start,
         sd.end_date as dinner_end,
         sd.status as dinner_status,
         sb.start_date as bfast_start,
         sb.end_date as bfast_end,
         sb.status as bfast_status,
         p.id as payment_id,
         p.status as payment_status,
         p.amount as payment_amount,
         p.paid_amount as payment_paid_amount,
         p.paid_amount_unverified as payment_paid_amount_unverified,
         p.month as payment_month,
         p.year as payment_year,
         p.payment_method,
         p.payment_reference,
         p.payment_notes,
         (p.proof_image IS NOT NULL) as has_proof,
         sk.breakfast_skips, sk.lunch_skips, sk.dinner_skips,
         sk.breakfast_rem_skips, sk.lunch_rem_skips, sk.dinner_rem_skips
       FROM users u
       LEFT JOIN plans sl ON sl.client_id = u.id AND sl.meal = 'Lunch'
       LEFT JOIN plans sd ON sd.client_id = u.id AND sd.meal = 'Dinner'
       LEFT JOIN plans sb ON sb.client_id = u.id AND sb.meal = 'Breakfast'
       LEFT JOIN plans s_latest ON s_latest.client_id = u.id AND s_latest.meal = 'latest'
       LEFT JOIN payments p ON p.client_id = u.id
         AND p.year = EXTRACT(YEAR FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))::int
         AND p.month = EXTRACT(MONTH FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))::int
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*) FILTER (WHERE sr.meal_type = 'Breakfast' AND sr.date >= COALESCE(sb.start_date, s_latest.start_date)) AS breakfast_skips,
           COUNT(*) FILTER (WHERE sr.meal_type = 'Lunch' AND sr.date >= COALESCE(sl.start_date, s_latest.start_date)) AS lunch_skips,
           COUNT(*) FILTER (WHERE sr.meal_type = 'Dinner' AND sr.date >= COALESCE(sd.start_date, s_latest.start_date)) AS dinner_skips,
           COUNT(*) FILTER (WHERE sr.meal_type = 'Breakfast' AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sb.start_date, s_latest.start_date))) AS breakfast_rem_skips,
           COUNT(*) FILTER (WHERE sr.meal_type = 'Lunch' AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sl.start_date, s_latest.start_date))) AS lunch_rem_skips,
           COUNT(*) FILTER (WHERE sr.meal_type = 'Dinner' AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sd.start_date, s_latest.start_date))) AS dinner_rem_skips
         FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.status = 'approved'
       ) sk ON true
       WHERE u.role = 'client'
       ORDER BY u.name`
    );

    const [subscriptions, skips] = await Promise.all([
      pool.query(`SELECT * FROM subscriptions WHERE status = 'active'`),
      pool.query(`SELECT client_id, meal_type, date, NULL::varchar AS subscription_id, NULL::integer AS skip_qty
                  FROM skip_requests WHERE status = 'approved'
                  UNION ALL
                  SELECT client_id, meal_type, date, subscription_id, skip_qty
                  FROM plan_skip_requests WHERE status = 'approved'`),
    ]);
    const plansByClient = new Map<string, Subscription[]>();
    const skipsByClient = new Map<string, typeof skips.rows>();
    for (const plan of subscriptions.rows) {
      const current = plansByClient.get(plan.client_id) || [];
      current.push(plan);
      plansByClient.set(plan.client_id, current);
    }
    for (const skip of skips.rows) {
      const current = skipsByClient.get(skip.client_id) || [];
      current.push(skip);
      skipsByClient.set(skip.client_id, current);
    }
    for (const row of result.rows) {
      const active = getCurrentActiveSubscriptions(plansByClient.get(row.id) || [], skipsByClient.get(row.id) || []);
      row.meal_summaries = summarizeMealPlans(plansByClient.get(row.id) || [], skipsByClient.get(row.id) || [], todayIST());
      if (active.length) row.sub_amount = active.reduce((sum, plan) => sum + Number(plan.amount || 0), 0);
    }
    return NextResponse.json<ApiResponse>({ success: true, data: result.rows });
  } catch (err) {
    console.error('[admin/clients GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { name, phone_number, location, pincode, gmap_link, password, delivery_note, subscription, subscriptions, diet_preference, diet_schedule } = await req.json();

    if (!name || !phone_number || !password || !pincode) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Name, phone number, password, and pincode are required' }, { status: 400 });
    }

    const mapLink = await usableMapLink(gmap_link);
    if (!mapLink) return NextResponse.json({ success: false, error: MAP_PIN_ERROR }, { status: 400 });

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = `client_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

    const db = await pool.connect();
    try {
      await db.query('BEGIN');

      await db.query(
        `INSERT INTO users (id, name, phone_number, role, location, pincode, gmap_link, username, password_hash, delivery_note, created_by, diet_preference, diet_schedule)
         VALUES ($1, $2, $3, 'client', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [userId, name, phone_number, location ?? '', pincode ?? null, mapLink, phone_number, passwordHash, delivery_note ?? '', session.id, diet_preference ?? 'Veg', JSON.stringify(diet_schedule ?? {})]
      );

      // Support either an array of subscriptions or a single subscription
      const subsToInsert: any[] = [];
      if (Array.isArray(subscriptions) && subscriptions.length > 0) {
        subsToInsert.push(...subscriptions);
      } else if (subscription && subscription.amount && subscription.start_date && subscription.end_date) {
        subsToInsert.push(subscription);
      }

      for (const sub of subsToInsert) {
        if (!Number.isFinite(Number(sub.amount)) || Number(sub.amount) < 0 || !sub.start_date || !sub.end_date || sub.start_date > sub.end_date) {
          await db.query('ROLLBACK');
          return NextResponse.json<ApiResponse>({ success: false, error: 'Enter a valid non-negative amount and subscription dates.' }, { status: 400 });
        }
        const subId = `sub_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        await db.query(
          `INSERT INTO subscriptions (id, client_id, type, amount, start_date, end_date, status, subscribe_lunch, subscribe_dinner, subscribe_breakfast, breakfast_qty, lunch_qty, dinner_qty, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12, $13)`,
          [
            subId,
            userId,
            sub.type || 'Monthly',
            sub.amount,
            sub.start_date,
            sub.end_date,
            sub.subscribe_lunch !== false,
            sub.subscribe_dinner !== false,
            sub.subscribe_breakfast === true,
            Math.max(1, parseInt(String(sub.breakfast_qty ?? 1), 10) || 1),
            Math.max(1, parseInt(String(sub.lunch_qty ?? 1), 10) || 1),
            Math.max(1, parseInt(String(sub.dinner_qty ?? 1), 10) || 1),
            session.id
          ]
        );

        // Create payment record for this month
        await adjustPaymentCycle(db, userId, sub.start_date, Number(sub.amount), subId);
      }

      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }

    return NextResponse.json<ApiResponse>({ success: true, data: { id: userId } }, { status: 201 });
  } catch (err: unknown) {
    console.error('[admin/clients POST]', err);
    if ((err as { code?: string }).code === '23505') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Phone number already registered' }, { status: 409 });
    }
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
