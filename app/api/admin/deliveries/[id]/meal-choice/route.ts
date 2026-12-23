import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
import type { ApiResponse, MealChoice } from '@/types';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (session?.role !== 'admin') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const { meal_choice, action } = await req.json();
  const release = action === 'release';
  if ((action !== undefined && !release) || (release ? meal_choice !== undefined : !['default', 'alternative'].includes(meal_choice))) {
    return NextResponse.json({ success: false, error: 'Choose a meal or release the admin override.' }, { status: 400 });
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const fail = async (error: string, status = 409) => {
      await db.query('ROLLBACK');
      return NextResponse.json({ success: false, error }, { status });
    };
    const initial = await db.query('SELECT client_id FROM daily_deliveries WHERE id=$1', [id]);
    if (!initial.rowCount) return await fail('Delivery not found', 404);
    // All meal writers serialize on the customer, including when no selection exists yet.
    const user = await db.query('SELECT diet_preference,diet_schedule FROM users WHERE id=$1 FOR UPDATE', [initial.rows[0].client_id]);
    const locked = await db.query('SELECT * FROM daily_deliveries WHERE id=$1 FOR UPDATE', [id]);
    const delivery = locked.rows[0];
    if (!delivery) return await fail('Delivery not found', 404);
    if (!['pending', 'assigned'].includes(delivery.status)) return await fail('This delivery is already completed or skipped.');
    const choice: MealChoice = release ? delivery.meal_choice : meal_choice;
    if (!release && choice === 'alternative') {
      const diet = resolveEffectiveDiet(user.rows[0].diet_preference, user.rows[0].diet_schedule, delivery.date, delivery.diet_override);
      const menu = await db.query('SELECT alt_items FROM weekly_menu WHERE day_of_week=$1 AND meal_type=$2 AND menu_type=$3',
        [getWeekdayNameIST(delivery.date), delivery.meal_type, diet === 'Non-Veg' ? 'non_veg' : 'veg']);
      if (!menu.rows[0]?.alt_items?.length) return await fail('No alternative complete meal is available for this meal.', 400);
    }
    const updated = await db.query(`UPDATE daily_deliveries
      SET meal_choice=$2,meal_choice_overridden_by_admin=$3,meal_choice_updated_at=now()
      WHERE id=$1 RETURNING id,client_id,date,meal_type,meal_choice,meal_choice_overridden_by_admin`, [id, choice, !release]);
    await db.query(`INSERT INTO client_meal_selections
      (id,client_id,date,meal_type,meal_choice,is_admin_override,updated_by,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now())
      ON CONFLICT(client_id,date,meal_type) DO UPDATE SET meal_choice=EXCLUDED.meal_choice,
        is_admin_override=EXCLUDED.is_admin_override,updated_by=$7,updated_at=now()`,
      [`msel_${randomUUID().replace(/-/g, '').slice(0, 12)}`, delivery.client_id, delivery.date, delivery.meal_type, choice, !release, session.id]);
    await db.query('COMMIT');
    return NextResponse.json<ApiResponse>({ success: true, data: updated.rows[0] });
  } catch (error) {
    await db.query('ROLLBACK');
    console.error('[admin/deliveries/[id]/meal-choice PATCH]', error);
    return NextResponse.json({ success: false, error: 'Could not update the meal choice.' }, { status: 500 });
  } finally { db.release(); }
}
