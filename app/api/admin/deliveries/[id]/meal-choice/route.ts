import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse, MealChoice } from '@/types';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const { meal_choice } = (await req.json()) as { meal_choice?: MealChoice };
    if (!meal_choice || !['default', 'alternative'].includes(meal_choice)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid meal_choice' }, { status: 400 });
    }

    const delRes = await pool.query(
      `UPDATE daily_deliveries
       SET meal_choice = $1, meal_choice_overridden_by_admin = true, meal_choice_updated_at = NOW()
       WHERE id = $2
       RETURNING id, client_id, date, meal_type, meal_choice, meal_choice_overridden_by_admin`,
      [meal_choice, id]
    );

    if (delRes.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Delivery not found' }, { status: 404 });
    }

    const d = delRes.rows[0];
    const selId = `msel_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await pool.query(
      `INSERT INTO client_meal_selections (id, client_id, date, meal_type, meal_choice, is_admin_override, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, true, $6, NOW())
       ON CONFLICT (client_id, date, meal_type)
       DO UPDATE SET meal_choice = EXCLUDED.meal_choice, is_admin_override = true, updated_by = $6, updated_at = NOW()`,
      [selId, d.client_id, d.date, d.meal_type, meal_choice, session.id]
    );

    return NextResponse.json<ApiResponse>({ success: true, data: d });
  } catch (err) {
    console.error('[admin/deliveries/[id]/meal-choice PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
