import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { todayIST } from '@/lib/dateUtils';
import { getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
import type { ApiResponse } from '@/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') ?? todayIST();
    const weekday = getWeekdayNameIST(date);

    const [result, menuRes] = await Promise.all([
      pool.query(
        `SELECT dd.*,
                u.name as client_name,
                u.phone_number,
                u.location,
                u.pincode,
                u.gmap_link,
                u.diet_preference,
                u.diet_schedule,
                u.delivery_note as delivery_note_client,
                sr.status as skip_status,
                sr.id as skip_req_id
         FROM daily_deliveries dd
         JOIN users u ON u.id = dd.client_id
         LEFT JOIN skip_requests sr ON sr.client_id = dd.client_id
           AND sr.date = dd.date AND sr.meal_type = dd.meal_type
         WHERE dd.delivery_person_id = $1
           AND dd.date = $2
           AND dd.status NOT IN ('skipped')
         ORDER BY u.location, u.name, dd.meal_type`,
        [session.id, date]
      ),
      pool.query(
        `SELECT menu_type, meal_type, items, alt_title, alt_items FROM weekly_menu WHERE day_of_week = $1`,
        [weekday]
      ),
    ]);

    const menuMap = new Map(
      menuRes.rows.map((m) => [`${m.menu_type}-${m.meal_type}`, m])
    );

    const rows = result.rows.map((row) => {
      const effectiveDiet = resolveEffectiveDiet(row.diet_preference, row.diet_schedule, date, row.diet_override);
      const menuType = effectiveDiet === 'Non-Veg' ? 'non_veg' : 'veg';
      const menu = menuMap.get(`${menuType}-${row.meal_type}`);
      const mealChoice = row.meal_choice === 'alternative' && menu?.alt_items?.length ? 'alternative' : 'default';
      return {
        ...row,
        effective_diet: effectiveDiet,
        meal_choice: mealChoice,
        box_return_status: row.box_return_status || 'pending',
        selected_meal_label:
          mealChoice === 'alternative'
            ? `Alternative: ${menu?.alt_title || 'Alternative Meal'}`
            : 'Default Meal',
      };
    });

    return NextResponse.json<ApiResponse>({ success: true, data: rows });
  } catch (err) {
    console.error('[delivery/today]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
