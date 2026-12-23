import { deliveredBoxes, returnedBoxes, quantityColumns, quantityJoin } from '@/lib/deliveryQuantity';
import { optimizeDeliveriesForToday } from '@/lib/routeOptimizer';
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
    const rider = await pool.query(`SELECT 1 FROM users WHERE id=$1 AND role='delivery_person' AND is_active=true`, [session.id]);
    if (!rider.rowCount) return NextResponse.json<ApiResponse>({ success: false, error: 'Account is inactive.' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') ?? todayIST();
    const weekday = getWeekdayNameIST(date);

    const [result, menuRes, pastRes] = await Promise.all([
      pool.query(
        `SELECT dd.*, ${quantityColumns},
                u.name as client_name,
                u.phone_number,
                u.location,
                u.pincode,
                u.gmap_link,
                u.diet_preference,
                u.diet_schedule,
                u.delivery_note as delivery_note_client,
                sr.status as skip_status,
                sr.id as skip_req_id,
                (sr.status = 'pending' OR EXISTS (SELECT 1 FROM plan_skip_requests ps
                  WHERE ps.client_id=dd.client_id AND ps.date=dd.date AND ps.meal_type=dd.meal_type AND ps.status='pending')) AS has_pending_skip
         FROM daily_deliveries dd
         ${quantityJoin('$2')}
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
      pool.query(
        `SELECT ${deliveredBoxes} AS boxes, ${returnedBoxes} AS collected, ${deliveredBoxes} - ${returnedBoxes} AS outstanding, dd.id, dd.client_id, dd.date, dd.meal_type, dd.box_return_status, dd.delivery_person_id,
                u.name AS client_name, u.phone_number, u.location, u.gmap_link
         FROM daily_deliveries dd
         JOIN users u ON u.id = dd.client_id
         WHERE dd.status = 'delivered'
           AND COALESCE(dd.box_return_status, 'pending') IN ('not_returned', 'pending')
           AND dd.date < $2::date
           AND (
             dd.delivery_person_id = $1
             OR EXISTS (
               SELECT 1 FROM daily_deliveries cur
               WHERE cur.client_id = dd.client_id
                 AND cur.delivery_person_id = $1
                 AND cur.date = $2::date
                 AND cur.status NOT IN ('skipped')
             )
           )
         ORDER BY dd.date DESC, dd.meal_type ASC`,
        [session.id, date]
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

    const optimizedRows = await optimizeDeliveriesForToday(rows, pool);

    return NextResponse.json({ success: true, data: optimizedRows, pastUnreturned: pastRes.rows });
  } catch (err) {
    console.error('[delivery/today]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
