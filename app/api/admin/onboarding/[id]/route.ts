import { usableMapLink, MAP_PIN_ERROR } from '@/lib/mapLocation';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import { requestedQuantities } from '@/lib/mealQuantities';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { adjustPaymentCycle } from '@/lib/paymentCycles';
import { addServiceDays, todayIST } from '@/lib/dateUtils';
import type { ApiResponse } from '@/types';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const body = (await req.json()) as {
      action?: 'approve' | 'reject';
      name?: string;
      phone_number?: string;
      location?: string;
      pincode?: string;
      gmap_link?: string;
      delivery_note?: string;
      diet_preference?: string;
      diet_schedule?: Record<string, string>;
      meal_types?: string[];
      package_name?: string;
      breakfast_qty?: number;
      lunch_qty?: number;
      dinner_qty?: number;
      amount?: number;
      start_date?: string;
      end_date?: string;
      password?: string;
    };
    const { action, amount, start_date, end_date, password } = body;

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

      const meals: string[] = Array.isArray(body.meal_types)
        ? body.meal_types
        : (Array.isArray(reqRow.meal_types) ? reqRow.meal_types : ['Lunch']);
      const quantities = requestedQuantities({ ...reqRow, ...body }, meals);
      if (!quantities || !meals.length || meals.some(m => !['Breakfast', 'Lunch', 'Dinner'].includes(m))) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Choose a meal and 1 to 10 boxes per meal.' }, { status: 400 });
      }

      // Approve: create client user (or reuse if phone already exists) + subscription + payment
      const finalName = (body.name ?? reqRow.name).trim();
      const finalPhone = (body.phone_number ?? reqRow.phone_number).trim();
      const defaultLoc = [reqRow.address_line, reqRow.location].filter(Boolean).join(', ');
      const fullLocation = (body.location ?? defaultLoc).trim();
      const finalPincode = (body.pincode ?? reqRow.pincode).trim();
      const finalGmap = await usableMapLink(body.gmap_link !== undefined ? body.gmap_link : reqRow.gmap_link);
      if (!finalGmap) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: MAP_PIN_ERROR }, { status: 400 });
      }
      const finalNote = body.delivery_note !== undefined ? body.delivery_note : (reqRow.delivery_note || '');
      const finalDietPref = body.diet_preference || reqRow.diet_preference || 'Veg';
      const finalDietSched = JSON.stringify(body.diet_schedule ?? reqRow.diet_schedule ?? {});

      const existingUser = await db.query(
        `SELECT id, role FROM users WHERE phone_number = $1 OR username = $1 LIMIT 1`,
        [finalPhone]
      );

      if (existingUser.rows[0] && existingUser.rows[0].role !== 'client') {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'This phone belongs to a staff account. Use a customer phone number.' }, { status: 409 });
      }

      let userId: string;
      if (existingUser.rows[0]) {
        userId = existingUser.rows[0].id;
        await db.query(
          `UPDATE users
           SET name = $1, phone_number = $2, username = $2, location = $3, pincode = $4, gmap_link = $5, delivery_note = $6,
               diet_preference = $7, diet_schedule = $8, is_active = true
           WHERE id = $9`,
          [
            finalName,
            finalPhone,
            fullLocation,
            finalPincode,
            finalGmap,
            finalNote,
            finalDietPref,
            finalDietSched,
            userId,
          ]
        );
      } else {
        userId = `client_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        const rawPassword = (password && password.trim()) || finalPhone.slice(-6) || '123456';
        const passwordHash = await bcrypt.hash(rawPassword, 10);
        await db.query(
          `INSERT INTO users (
             id, name, phone_number, role, location, pincode, gmap_link,
             username, password_hash, delivery_note, created_by, diet_preference, diet_schedule
           )
           VALUES ($1, $2, $3, 'client', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            userId,
            finalName,
            finalPhone,
            fullLocation,
            finalPincode,
            finalGmap,
            finalPhone,
            passwordHash,
            finalNote,
            session.id,
            finalDietPref,
            finalDietSched,
          ]
        );
      }

      const startStr = (start_date || reqRow.preferred_start_date || todayIST()).toString().slice(0, 10);
      const endStr =
        end_date ||
        addServiceDays(new Date(`${startStr}T12:00:00`), 25).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const subAmount = amount != null ? Number(amount) : Number(reqRow.estimated_amount || 0);
      if (!Number.isFinite(subAmount) || subAmount < 0) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Enter a valid non-negative total.' }, { status: 400 });
      }
      const subId = `sub_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      await db.query(
        `INSERT INTO subscriptions (
           id, client_id, type, amount, start_date, end_date, status,
           subscribe_breakfast, subscribe_lunch, subscribe_dinner,
           breakfast_qty, lunch_qty, dinner_qty, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12, $13)`,
        [
          subId,
          userId,
          body.package_name || reqRow.package_name || 'Monthly',
          subAmount,
          startStr,
          endStr,
          meals.includes('Breakfast'),
          meals.includes('Lunch'),
          meals.includes('Dinner'),
          quantities.breakfast_qty,
          quantities.lunch_qty,
          quantities.dinner_qty,
          session.id,
        ]
      );

      await adjustPaymentCycle(db, userId, startStr, subAmount, subId);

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
