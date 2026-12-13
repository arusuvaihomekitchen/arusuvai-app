import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { addServiceDays } from '@/lib/dateUtils';
import { checkMealCutoff, getTodayIST, getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
import type { ApiResponse, DietSchedule, MealChoice, MealType } from '@/types';

const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner'];

async function getActiveSubscriptionMeals(clientId: string, dateStr: string): Promise<Set<MealType>> {
  const subs = await pool.query(
    `SELECT start_date, end_date, subscribe_breakfast, subscribe_lunch, subscribe_dinner
     FROM subscriptions
     WHERE client_id = $1 AND status = 'active' AND start_date <= $2
     ORDER BY created_at DESC`,
    [clientId, dateStr]
  );
  const skips = await pool.query(
    `SELECT meal_type, COUNT(*) AS cnt
     FROM skip_requests
     WHERE client_id = $1 AND status = 'approved'
     GROUP BY meal_type`,
    [clientId]
  );
  const skipMap = new Map<string, number>();
  for (const r of skips.rows) skipMap.set(r.meal_type, parseInt(r.cnt, 10));

  const active = new Set<MealType>();
  for (const s of subs.rows) {
    const check = (meal: MealType, flag: boolean) => {
      if (!flag) return;
      const adjEnd = addServiceDays(new Date(s.end_date), skipMap.get(meal) || 0);
      const endStr = adjEnd.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      if (dateStr <= endStr) active.add(meal);
    };
    check('Breakfast', s.subscribe_breakfast === true);
    check('Lunch', s.subscribe_lunch === true);
    check('Dinner', s.subscribe_dinner === true);
  }
  return active;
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
    const menuType = effectiveDiet === 'Non-Veg' ? 'non_veg' : 'veg';

    const [activeMeals, menuRes, selRes, delRes] = await Promise.all([
      getActiveSubscriptionMeals(session.id, date),
      pool.query(
        `SELECT meal_type, items, alt_title, alt_items, is_veg_override
         FROM weekly_menu
         WHERE day_of_week = $1 AND menu_type = $2`,
        [weekday, menuType]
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

    const menuByMeal = new Map(menuRes.rows.map((r) => [r.meal_type, r]));
    const selByMeal = new Map(selRes.rows.map((r) => [r.meal_type, r]));
    const delByMeal = new Map(delRes.rows.map((r) => [r.meal_type, r]));

    const meals = MEAL_TYPES.filter((m) => activeMeals.has(m)).map((mealType) => {
      const menuRow = menuByMeal.get(mealType);
      const selRow = selByMeal.get(mealType);
      const delRow = delByMeal.get(mealType);
      const cutoff = checkMealCutoff(date, mealType);
      const deliveryLocked = delRow && ['delivered', 'skipped'].includes(delRow.status);
      const currentChoice: MealChoice = (delRow?.meal_choice || selRow?.meal_choice || 'default') as MealChoice;
      const isAdminOverride = Boolean(delRow?.meal_choice_overridden_by_admin ?? selRow?.is_admin_override);
      const altItems: string[] = Array.isArray(menuRow?.alt_items) ? menuRow.alt_items : [];

      return {
        meal_type: mealType,
        default_items: Array.isArray(menuRow?.items) ? menuRow.items : [],
        alt_title: menuRow?.alt_title || 'Alternative Meal',
        alt_items: altItems,
        has_alternative: altItems.length > 0,
        meal_choice: currentChoice,
        is_admin_override: isAdminOverride,
        delivery_status: delRow?.status || 'scheduled',
        can_change: cutoff.allowed && !deliveryLocked && altItems.length > 0,
        cutoff_label: cutoff.cutoffLabel,
        cutoff_reason: deliveryLocked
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

    if (!date || !meal_type || !meal_choice) {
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

    const activeMeals = await getActiveSubscriptionMeals(session.id, date);
    if (!activeMeals.has(meal_type)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `No active ${meal_type} subscription for ${date}.` },
        { status: 400 }
      );
    }

    if (meal_choice === 'alternative') {
      const userRes = await pool.query(`SELECT diet_preference, diet_schedule FROM users WHERE id = $1`, [session.id]);
      const user = userRes.rows[0];
      const effectiveDiet = resolveEffectiveDiet(user?.diet_preference, user?.diet_schedule, date);
      const menuType = effectiveDiet === 'Non-Veg' ? 'non_veg' : 'veg';
      const weekday = getWeekdayNameIST(date);
      const menuRes = await pool.query(
        `SELECT alt_items FROM weekly_menu WHERE day_of_week = $1 AND meal_type = $2 AND menu_type = $3`,
        [weekday, meal_type, menuType]
      );
      const altItems = menuRes.rows[0]?.alt_items;
      if (!Array.isArray(altItems) || altItems.length === 0) {
        return NextResponse.json<ApiResponse>(
          { success: false, error: 'No alternative complete meal is available for this meal.' },
          { status: 400 }
        );
      }
    }

    const existingDel = await pool.query(
      `SELECT id, status FROM daily_deliveries WHERE client_id = $1 AND date = $2 AND meal_type = $3`,
      [session.id, date, meal_type]
    );
    if (existingDel.rows[0] && ['delivered', 'skipped'].includes(existingDel.rows[0].status)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `Cannot change meal choice after delivery is ${existingDel.rows[0].status}.` },
        { status: 400 }
      );
    }

    const selId = `msel_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await pool.query(
      `INSERT INTO client_meal_selections (id, client_id, date, meal_type, meal_choice, is_admin_override, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, false, $6, NOW())
       ON CONFLICT (client_id, date, meal_type)
       DO UPDATE SET meal_choice = EXCLUDED.meal_choice, is_admin_override = false, updated_by = $6, updated_at = NOW()`,
      [selId, session.id, date, meal_type, meal_choice, session.id]
    );

    if (existingDel.rows[0]) {
      await pool.query(
        `UPDATE daily_deliveries
         SET meal_choice = $1, meal_choice_overridden_by_admin = false, meal_choice_updated_at = NOW()
         WHERE id = $2`,
        [meal_choice, existingDel.rows[0].id]
      );
    }

    return NextResponse.json<ApiResponse>({ success: true, data: { date, meal_type, meal_choice } });
  } catch (err) {
    console.error('[client/meal-choice POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
