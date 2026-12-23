import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { planQuantities } from '@/lib/deliveryQuantity';
import { checkMealCutoff, getTodayIST, getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
import type { ApiResponse, DietSchedule, MealChoice, MealType } from '@/types';

const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner'];

async function getActiveSubscriptionMeals(clientId: string, dateStr: string, db: Pick<typeof pool, 'query'> = pool): Promise<Set<MealType>> {
  const result = await db.query(`SELECT meal_type FROM (${planQuantities('$2', '$1')}) meals`, [clientId, dateStr]);
  return new Set<MealType>(result.rows.map(row => row.meal_type as MealType));
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'client') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const date = (searchParams.get('date') || getTodayIST()).slice(0, 10);
    const weekday = getWeekdayNameIST(date);

    const userRes = await pool.query(
      `SELECT diet_preference, diet_schedule FROM users WHERE id = $1`,
      [session.id]
    );
    const user = userRes.rows[0];
    if (!user) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'User not found' }, { status: 404 });
    }

    const effectiveDiet = resolveEffectiveDiet(
      user.diet_preference,
      user.diet_schedule as DietSchedule,
      date
    );
    const [activeMeals, menuRes, selRes, delRes] = await Promise.all([
      getActiveSubscriptionMeals(session.id, date),
      pool.query(
        `SELECT menu_type, meal_type, items, alt_title, alt_items, is_veg_override
         FROM weekly_menu
         WHERE day_of_week = $1 AND menu_type IN ('veg', 'non_veg')`,
        [weekday]
      ),
      pool.query(
        `SELECT meal_type, meal_choice, is_admin_override
         FROM client_meal_selections
         WHERE client_id = $1 AND date = $2`,
        [session.id, date]
      ),
      pool.query(
        `SELECT meal_type, status, meal_choice, meal_choice_overridden_by_admin, diet_override
         FROM daily_deliveries
         WHERE client_id = $1 AND date = $2`,
        [session.id, date]
      ),
    ]);

    const menuByMeal = new Map(menuRes.rows.map((r) => [`${r.menu_type}-${r.meal_type}`, r]));
    const selByMeal = new Map(selRes.rows.map((r) => [r.meal_type, r]));
    const delByMeal = new Map(delRes.rows.map((r) => [r.meal_type, r]));

    const meals = MEAL_TYPES.filter((m) => activeMeals.has(m)).map((mealType) => {
      const selRow = selByMeal.get(mealType);
      const delRow = delByMeal.get(mealType);
      const mealDiet = resolveEffectiveDiet(user.diet_preference, user.diet_schedule as DietSchedule, date, delRow?.diet_override);
      const menuRow = menuByMeal.get(`${mealDiet === 'Non-Veg' ? 'non_veg' : 'veg'}-${mealType}`);
      const cutoff = checkMealCutoff(date, mealType);
      const deliveryLocked = delRow && ['delivered', 'skipped', 'not_available'].includes(delRow.status);
      const currentChoice: MealChoice = (delRow?.meal_choice || selRow?.meal_choice || 'default') as MealChoice;
      const isAdminOverride = Boolean(delRow?.meal_choice_overridden_by_admin || selRow?.is_admin_override);
      const altItems: string[] = Array.isArray(menuRow?.alt_items) ? menuRow.alt_items : [];

      return {
        meal_type: mealType,
        effective_diet: mealDiet,
        default_items: Array.isArray(menuRow?.items) ? menuRow.items : [],
        alt_title: menuRow?.alt_title || 'Alternative Meal',
        alt_items: altItems,
        has_alternative: altItems.length > 0,
        meal_choice: currentChoice,
        is_admin_override: isAdminOverride,
        delivery_status: delRow?.status || 'scheduled',
        can_change: cutoff.allowed && !deliveryLocked && !isAdminOverride && altItems.length > 0,
        cutoff_label: cutoff.cutoffLabel,
        cutoff_reason: isAdminOverride ? 'Admin has set this meal. Contact the kitchen to change it.' : deliveryLocked
          ? `Delivery is already ${delRow.status}.`
          : cutoff.reason || (altItems.length === 0 ? 'No alternative meal set for this day.' : undefined),
      };
    });

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        date,
        weekday,
        effective_diet: effectiveDiet,
        meals,
      },
    });
  } catch (err) {
    console.error('[client/meal-choice GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'client') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { date, meal_type, meal_choice } = (await req.json()) as {
      date?: string;
      meal_type?: MealType;
      meal_choice?: MealChoice;
    };

    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || !meal_type || !meal_choice) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'date, meal_type, and meal_choice are required' },
        { status: 400 }
      );
    }
    if (!MEAL_TYPES.includes(meal_type)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid meal_type' }, { status: 400 });
    }
    if (!['default', 'alternative'].includes(meal_choice)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid meal_choice' }, { status: 400 });
    }

    const cutoff = checkMealCutoff(date, meal_type);
    if (!cutoff.allowed) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: cutoff.reason || 'Cutoff time has passed.' },
        { status: 400 }
      );
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const fail = async (error: string, status = 400) => {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error }, { status });
      };
      const userRes = await db.query('SELECT diet_preference,diet_schedule FROM users WHERE id=$1 FOR UPDATE', [session.id]);
      const existingDel = await db.query(
        'SELECT * FROM daily_deliveries WHERE client_id=$1 AND date=$2 AND meal_type=$3 FOR UPDATE', [session.id, date, meal_type]);
      const selection = await db.query(
        'SELECT is_admin_override FROM client_meal_selections WHERE client_id=$1 AND date=$2 AND meal_type=$3 FOR UPDATE', [session.id, date, meal_type]);
      const delivery = existingDel.rows[0];
      if (delivery?.meal_choice_overridden_by_admin || selection.rows[0]?.is_admin_override) {
        return await fail('Admin has set this meal. Contact the kitchen to change it.', 409);
      }
      if (delivery && !['pending', 'assigned'].includes(delivery.status)) {
        return await fail(`Cannot change meal choice after delivery is ${delivery.status}.`);
      }
      const activeMeals = await getActiveSubscriptionMeals(session.id, date, db);
      if (!activeMeals.has(meal_type)) return await fail(`No active ${meal_type} subscription for ${date}.`);
      if (meal_choice === 'alternative') {
        const user = userRes.rows[0];
        const diet = resolveEffectiveDiet(user?.diet_preference, user?.diet_schedule, date, delivery?.diet_override);
        const menu = await db.query('SELECT alt_items FROM weekly_menu WHERE day_of_week=$1 AND meal_type=$2 AND menu_type=$3',
          [getWeekdayNameIST(date), meal_type, diet === 'Non-Veg' ? 'non_veg' : 'veg']);
        if (!menu.rows[0]?.alt_items?.length) return await fail('No alternative complete meal is available for this meal.');
      }
      await db.query(`INSERT INTO client_meal_selections
        (id,client_id,date,meal_type,meal_choice,is_admin_override,updated_by,updated_at)
        VALUES($1,$2,$3,$4,$5,false,$2,now())
        ON CONFLICT(client_id,date,meal_type) DO UPDATE SET meal_choice=EXCLUDED.meal_choice,
          is_admin_override=false,updated_by=$2,updated_at=now()`,
        [`msel_${randomUUID().replace(/-/g, '').slice(0, 12)}`, session.id, date, meal_type, meal_choice]);
      if (delivery) await db.query(`UPDATE daily_deliveries SET meal_choice=$2,
        meal_choice_overridden_by_admin=false,meal_choice_updated_at=now() WHERE id=$1`, [delivery.id, meal_choice]);
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: { date, meal_type, meal_choice } });
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { db.release(); }

  } catch (err) {
    console.error('[client/meal-choice POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
