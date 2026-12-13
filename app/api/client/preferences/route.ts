import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse, DietPreference, DietSchedule } from '@/types';

const VALID_PREFS: DietPreference[] = ['Veg', 'Non-Veg', 'Mix & Match'];

export async function GET() {
  try {
    const session = await getSession();
    if (!session || session.role !== 'client') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const res = await pool.query(
      `SELECT id, name, phone_number, location, pincode, gmap_link, delivery_note, diet_preference, diet_schedule
       FROM users WHERE id = $1`,
      [session.id]
    );
    return NextResponse.json<ApiResponse>({ success: true, data: res.rows[0] || null });
  } catch (err) {
    console.error('[client/preferences GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'client') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const {
      location,
      pincode,
      gmap_link,
      delivery_note,
      diet_preference,
      diet_schedule,
    } = body as {
      location?: string;
      pincode?: string;
      gmap_link?: string;
      delivery_note?: string;
      diet_preference?: DietPreference;
      diet_schedule?: DietSchedule;
    };

    if (diet_preference && !VALID_PREFS.includes(diet_preference)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid diet_preference' }, { status: 400 });
    }

    const updates: string[] = [];
    const values: unknown[] = [session.id];
    let idx = 2;

    if (location !== undefined) { updates.push(`location = $${idx++}`); values.push(location.trim()); }
    if (pincode !== undefined) { updates.push(`pincode = $${idx++}`); values.push(pincode.trim()); }
    if (gmap_link !== undefined) { updates.push(`gmap_link = $${idx++}`); values.push(gmap_link.trim() || null); }
    if (delivery_note !== undefined) { updates.push(`delivery_note = $${idx++}`); values.push(delivery_note.trim()); }
    if (diet_preference !== undefined) { updates.push(`diet_preference = $${idx++}`); values.push(diet_preference); }
    if (diet_schedule !== undefined) {
      updates.push(`diet_schedule = $${idx++}`);
      values.push(JSON.stringify(diet_schedule || {}));
    }

    if (updates.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'No fields provided' }, { status: 400 });
    }

    const res = await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $1
       RETURNING id, name, phone_number, location, pincode, gmap_link, delivery_note, diet_preference, diet_schedule`,
      values
    );

    return NextResponse.json<ApiResponse>({ success: true, data: res.rows[0] });
  } catch (err) {
    console.error('[client/preferences PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
