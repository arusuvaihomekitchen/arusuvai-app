import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function GET() {
  try {
    const result = await pool.query(
      `SELECT
         u.*,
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
         p.payment_id,
         p.status as payment_status,
         p.amount as payment_amount,
         p.month as payment_month,
         p.year as payment_year,
         p.payment_method,
         p.payment_reference,
         p.payment_notes,
         p.proof_image,
         COALESCE(b_skips.count, 0) as breakfast_skips,
         COALESCE(l_skips.count, 0) as lunch_skips,
         COALESCE(d_skips.count, 0) as dinner_skips,
         COALESCE(b_rem_skips.count, 0) as breakfast_rem_skips,
         COALESCE(l_rem_skips.count, 0) as lunch_rem_skips,
         COALESCE(d_rem_skips.count, 0) as dinner_rem_skips
       FROM users u
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_lunch = true
         ORDER BY (status = 'active' AND end_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) DESC, (status = 'active') DESC, end_date DESC, created_at DESC LIMIT 1
       ) sl ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_dinner = true
         ORDER BY (status = 'active' AND end_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) DESC, (status = 'active') DESC, end_date DESC, created_at DESC LIMIT 1
       ) sd ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_breakfast = true
         ORDER BY (status = 'active' AND end_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) DESC, (status = 'active') DESC, end_date DESC, created_at DESC LIMIT 1
       ) sb ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id
         ORDER BY (status = 'active' AND end_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) DESC, end_date DESC, created_at DESC LIMIT 1
       ) s_latest ON true
       LEFT JOIN LATERAL (
         SELECT id as payment_id, status, amount, month, year, payment_method, payment_reference, payment_notes, proof_image FROM payments
         WHERE client_id = u.id 
           AND year = EXTRACT(YEAR FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))
           AND month = EXTRACT(MONTH FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))
         LIMIT 1
       ) p ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Lunch' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sl.start_date, s_latest.start_date)
       ) l_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Lunch' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sl.start_date, s_latest.start_date))
       ) l_rem_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Dinner' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sd.start_date, s_latest.start_date)
       ) d_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Dinner' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sd.start_date, s_latest.start_date))
       ) d_rem_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Breakfast' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sb.start_date, s_latest.start_date)
       ) b_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Breakfast' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sb.start_date, s_latest.start_date))
       ) b_rem_skips ON true
       WHERE u.role = 'client'
       ORDER BY u.name`
    );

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

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = `client_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

    const db = await pool.connect();
    try {
      await db.query('BEGIN');

      await db.query(
        `INSERT INTO users (id, name, phone_number, role, location, pincode, gmap_link, username, password_hash, delivery_note, created_by, diet_preference, diet_schedule)
         VALUES ($1, $2, $3, 'client', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [userId, name, phone_number, location ?? '', pincode ?? null, gmap_link ?? null, phone_number, passwordHash, delivery_note ?? '', session.id, diet_preference ?? 'Veg', JSON.stringify(diet_schedule ?? {})]
      );

      // Support either an array of subscriptions or a single subscription
      const subsToInsert: any[] = [];
      if (Array.isArray(subscriptions) && subscriptions.length > 0) {
        subsToInsert.push(...subscriptions);
      } else if (subscription && subscription.amount && subscription.start_date && subscription.end_date) {
        subsToInsert.push(subscription);
      }

      for (const sub of subsToInsert) {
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
        const startDate = new Date(sub.start_date);
        const payId = `${userId}-${startDate.getFullYear()}-${startDate.getMonth() + 1}`;
        await db.query(
          `INSERT INTO payments (id, client_id, subscription_id, month, year, amount, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'unpaid')
           ON CONFLICT (client_id, year, month) DO UPDATE SET amount = payments.amount + EXCLUDED.amount`,
          [payId, userId, subId, startDate.getMonth() + 1, startDate.getFullYear(), sub.amount]
        );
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
