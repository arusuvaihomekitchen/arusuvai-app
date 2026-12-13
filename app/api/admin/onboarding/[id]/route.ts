import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { addServiceDays, todayIST } from '@/lib/dateUtils';
import type { ApiResponse } from '@/types';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const { action, amount, start_date, end_date, password } = (await req.json()) as {
      action?: 'approve' | 'reject';
      amount?: number;
      start_date?: string;
      end_date?: string;
      password?: string;
    };

    if (!action || !['approve', 'reject'].includes(action)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'action must be approve or reject' }, { status: 400 });
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const reqRes = await db.query(
        `SELECT * FROM onboarding_requests WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const reqRow = reqRes.rows[0];
      if (!reqRow) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Onboarding request not found' }, { status: 404 });
      }
      if (reqRow.status !== 'pending') {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: `Request is already ${reqRow.status}` }, { status: 400 });
      }

      if (action === 'reject') {
        await db.query(
          `UPDATE onboarding_requests SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW() WHERE id = $2`,
          [session.id, id]
        );
        await db.query('COMMIT');
        return NextResponse.json<ApiResponse>({ success: true, data: { status: 'rejected' } });
      }

      // Approve: create client user (or reuse if phone already exists) + subscription + payment
      const existingUser = await db.query(
        `SELECT id FROM users WHERE phone_number = $1 OR username = $1 LIMIT 1`,
        [reqRow.phone_number]
      );

      let userId: string;
      const fullLocation = [reqRow.address_line, reqRow.location].filter(Boolean).join(', ');
      if (existingUser.rows[0]) {
        userId = existingUser.rows[0].id;
        await db.query(
          `UPDATE users
           SET name = $1, location = $2, pincode = $3, gmap_link = $4, delivery_note = $5,
               diet_preference = $6, diet_schedule = $7, is_active = true
           WHERE id = $8`,
          [
            reqRow.name,
            fullLocation,
            reqRow.pincode,
            reqRow.gmap_link || null,
            reqRow.delivery_note || '',
            reqRow.diet_preference || 'Veg',
            JSON.stringify(reqRow.diet_schedule || {}),
            userId,
          ]
        );
      } else {
        userId = `client_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        const rawPassword = (password && password.trim()) || reqRow.phone_number.slice(-6) || '123456';
        const passwordHash = await bcrypt.hash(rawPassword, 10);
        await db.query(
          `INSERT INTO users (
             id, name, phone_number, role, location, pincode, gmap_link,
             username, password_hash, delivery_note, created_by, diet_preference, diet_schedule
           )
           VALUES ($1, $2, $3, 'client', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            userId,
            reqRow.name,
            reqRow.phone_number,
            fullLocation,
            reqRow.pincode,
            reqRow.gmap_link || null,
            reqRow.phone_number,
            passwordHash,
            reqRow.delivery_note || '',
            session.id,
            reqRow.diet_preference || 'Veg',
            JSON.stringify(reqRow.diet_schedule || {}),
          ]
        );
      }

      const startStr = (start_date || reqRow.preferred_start_date || todayIST()).toString().slice(0, 10);
      const endStr =
        end_date ||
        addServiceDays(new Date(`${startStr}T12:00:00`), 25).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const subAmount = amount != null ? Number(amount) : Number(reqRow.estimated_amount || 0);
      const meals: string[] = Array.isArray(reqRow.meal_types) ? reqRow.meal_types : ['Lunch'];

      const subId = `sub_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      await db.query(
        `INSERT INTO subscriptions (
           id, client_id, type, amount, start_date, end_date, status,
           subscribe_breakfast, subscribe_lunch, subscribe_dinner, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10)`,
        [
          subId,
          userId,
          reqRow.package_name || 'Monthly',
          subAmount,
          startStr,
          endStr,
          meals.includes('Breakfast'),
          meals.includes('Lunch'),
          meals.includes('Dinner'),
          session.id,
        ]
      );

      const startDt = new Date(`${startStr}T12:00:00`);
      const payId = `${userId}-${startDt.getFullYear()}-${startDt.getMonth() + 1}`;
      await db.query(
        `INSERT INTO payments (id, client_id, subscription_id, month, year, amount, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'unpaid')
         ON CONFLICT (client_id, year, month) DO UPDATE SET amount = COALESCE(payments.amount, 0) + EXCLUDED.amount`,
        [payId, userId, subId, startDt.getMonth() + 1, startDt.getFullYear(), subAmount]
      );

      await db.query(
        `UPDATE onboarding_requests
         SET status = 'approved', created_user_id = $1, reviewed_by = $2, reviewed_at = NOW()
         WHERE id = $3`,
        [userId, session.id, id]
      );

      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: { status: 'approved', client_id: userId } });
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  } catch (err) {
    console.error('[admin/onboarding/[id] PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Could not process onboarding request' }, { status: 500 });
  }
}
