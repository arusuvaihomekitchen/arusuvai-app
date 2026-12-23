import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import type { ApiResponse } from '@/types';

export async function GET() {
  try {
    const result = await pool.query(
      `SELECT location, charge, pincode, effective_from FROM location_fares ORDER BY location`
    );
    return NextResponse.json<ApiResponse>({ success: true, data: result.rows });
  } catch (err) {
    console.error('[admin/pricing GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { location, charge, pincode, originalLocation } = await req.json();

    if (typeof location !== 'string' || !location.trim() || typeof charge !== 'number' || !Number.isFinite(charge) || charge < 0 || charge > 99999999.99 ||
        (pincode != null && pincode !== '' && !/^\d{6}$/.test(String(pincode).trim()))) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Enter an area, a non-negative charge, and an optional 6-digit pincode.' }, { status: 400 });
    }
    const name = location.trim();
    const pin = pincode ? String(pincode).trim() : null;
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('LOCK TABLE location_fares IN SHARE ROW EXCLUSIVE MODE');
      const duplicate = await db.query('SELECT location FROM location_fares WHERE lower(trim(location)) = lower($1) AND location <> $2', [name, originalLocation ?? '']);
      if (duplicate.rowCount) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'An area with this name already exists.' }, { status: 409 });
      }
      const result = originalLocation
        ? await db.query('UPDATE location_fares SET location=$1, charge=$2, pincode=$3, effective_from=CURRENT_DATE WHERE location=$4 RETURNING *', [name, charge, pin, originalLocation])
        : await db.query('INSERT INTO location_fares (location, charge, pincode, effective_from) VALUES ($1,$2,$3,CURRENT_DATE) RETURNING *', [name, charge, pin]);
      if (!result.rowCount) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Area no longer exists. Refresh and try again.' }, { status: 404 });
      }
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally { db.release(); }
  } catch (err) {
    console.error('[admin/pricing PUT]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { location } = await req.json();
    if (typeof location !== 'string' || !location.trim()) return NextResponse.json({ success: false, error: 'Choose an area.' }, { status: 400 });
    const result = await pool.query('DELETE FROM location_fares WHERE location=$1 RETURNING location', [location]);
    if (!result.rowCount) return NextResponse.json({ success: false, error: 'Area no longer exists.' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[admin/pricing DELETE]', err);
    return NextResponse.json({ success: false, error: 'Could not remove the area.' }, { status: 500 });
  }
}
