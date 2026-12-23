import { planQuantities, quantityColumns, quantityJoin } from '@/lib/deliveryQuantity';
import pool from '@/lib/db';
import { getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
import { todayIST } from '@/lib/dateUtils';
import type { BoxReturnStatus, DietSchedule, MealChoice } from '@/types';

export interface EnrichedTodayDelivery {
  id: string;
  client_id: string;
  client_name: string;
  phone_number: string;
  location: string;
  pincode: string;
  gmap_link: string | null;
  diet_preference: string;
  rice_quantity: number | null;
  diet_schedule: DietSchedule;
  diet_override: string | null;
  effective_diet: 'Veg' | 'Non-Veg';
  delivery_note_client: string;
  delivery_person_id: string | null;
  delivery_person_name: string | null;
  date: string;
  meal_type: 'Breakfast' | 'Lunch' | 'Dinner';
  status: string;
  skip_request_id: string | null;
  skip_status: string | null;
  skip_req_id: string | null;
  plan_skip_requests: { id: string; skip_qty: number; status: 'pending' | 'approved'; plan_start: string; plan_end: string; plan_type: string; plan_number: number }[];
  assigned_at: string | null;
  delivered_at: string | null;
  delivery_note: string | null;
  meal_choice: MealChoice;
  meal_choice_overridden_by_admin: boolean;
  meal_qty: number;
  plan_qty: number;
  returned_qty?: number | null;
  box_return_status: BoxReturnStatus;
  box_return_updated_at: string | null;
  has_alternative: boolean;
  alt_title: string;
  default_items: string[];
  alt_items: string[];
  selected_meal_label: string;
  selected_meal_items: string[];
}

// A single statement reconciles missing and obsolete rows against the same snapshot.
// Existing deliveries retain their assignment, choice, status and return history.
async function syncDeliveries(date: string) {
  await pool.query(
    `WITH eligible AS (
       SELECT q.client_id, q.meal_type
       FROM (${planQuantities('$1')}) q
       JOIN users u ON u.id = q.client_id AND u.role = 'client' AND u.is_active
     ), obsolete AS (
       DELETE FROM daily_deliveries dd
       WHERE dd.date = $1 AND dd.status IN ('pending', 'assigned', 'skipped')
         AND NOT EXISTS (
           SELECT 1 FROM eligible e
           WHERE e.client_id = dd.client_id AND e.meal_type = dd.meal_type
         )
     )
     INSERT INTO daily_deliveries
       (id, client_id, date, meal_type, status, skip_request_id, meal_choice, meal_choice_overridden_by_admin)
     SELECT 'del_' || left(replace(gen_random_uuid()::text, '-', ''), 12),
            e.client_id, $1, e.meal_type,
            CASE WHEN sr.id IS NULL THEN 'pending' ELSE 'skipped' END,
            sr.id, COALESCE(cms.meal_choice, 'default'), COALESCE(cms.is_admin_override, false)
     FROM eligible e
     LEFT JOIN skip_requests sr ON sr.client_id = e.client_id AND sr.meal_type = e.meal_type
       AND sr.date = $1 AND sr.status = 'approved'
     LEFT JOIN client_meal_selections cms ON cms.client_id = e.client_id
       AND cms.meal_type = e.meal_type AND cms.date = $1
     WHERE NOT EXISTS (
       SELECT 1 FROM daily_deliveries dd
       WHERE dd.date = $1 AND dd.client_id = e.client_id AND dd.meal_type = e.meal_type
     )
     ON CONFLICT (client_id, date, meal_type) DO NOTHING`,
    [date]
  );
}

export async function syncAndFetchTodayDeliveries(date: string, skipSync = false): Promise<EnrichedTodayDelivery[]> {
  const weekday = getWeekdayNameIST(date);
  if (weekday === 'Sunday') return [];

  // Both Today's List and its GET export must respect local read-only mode.
  const sync = skipSync || date < todayIST() || process.env.READ_ONLY_MODE === 'true'
    ? Promise.resolve()
    : syncDeliveries(date);

  const [deliveriesRes, menuRes] = await Promise.all([
    sync.then(() => pool.query(
      `SELECT dd.*,
              ${quantityColumns},
              u.name as client_name,
              u.phone_number,
              u.location,
              u.pincode,
              u.gmap_link,
              u.diet_preference,
              u.rice_quantity,
              u.diet_schedule,
              u.delivery_note as delivery_note_client,
              dp.name as delivery_person_name,
              sr.status as skip_status,
              sr.id as skip_req_id,
              COALESCE((SELECT json_agg(json_build_object('id', ps.id, 'skip_qty', ps.skip_qty, 'status', ps.status,
                'plan_start', s.start_date, 'plan_end', s.end_date, 'plan_type', s.type,
                'plan_number', (SELECT COUNT(*)::int + 1 FROM subscriptions earlier WHERE earlier.client_id=s.client_id
                  AND (earlier.created_at, earlier.id) < (s.created_at, s.id))) ORDER BY ps.requested_at)
                FROM plan_skip_requests ps JOIN subscriptions s ON s.id=ps.subscription_id
                WHERE ps.client_id=dd.client_id AND ps.date=dd.date AND ps.meal_type=dd.meal_type AND ps.status IN ('pending','approved')), '[]'::json) AS plan_skip_requests,
              cms.meal_choice as sel_meal_choice,
              cms.is_admin_override as sel_admin_override
       FROM daily_deliveries dd
       JOIN users u ON u.id = dd.client_id
       ${quantityJoin('$1')}
       LEFT JOIN users dp ON dp.id = dd.delivery_person_id
       LEFT JOIN skip_requests sr ON sr.client_id = dd.client_id
         AND sr.date = dd.date AND sr.meal_type = dd.meal_type AND sr.status = 'pending'
       LEFT JOIN client_meal_selections cms ON cms.client_id = dd.client_id
         AND cms.date = dd.date AND cms.meal_type = dd.meal_type
       WHERE dd.date = $1
       ORDER BY u.pincode ASC NULLS LAST, u.location ASC, u.name ASC, dd.meal_type ASC`,
      [date]
    )),
    pool.query(
      `SELECT menu_type, meal_type, items, alt_title, alt_items
       FROM weekly_menu
       WHERE day_of_week = $1`,
      [weekday]
    ),
  ]);

  const menuMap = new Map<string, { items: string[]; alt_title: string; alt_items: string[] }>();
  for (const m of menuRes.rows) {
    menuMap.set(`${m.menu_type}-${m.meal_type}`, {
      items: Array.isArray(m.items) ? m.items : [],
      alt_title: m.alt_title || '',
      alt_items: Array.isArray(m.alt_items) ? m.alt_items : [],
    });
  }

  return deliveriesRes.rows.map((row) => {
    const effectiveDiet = resolveEffectiveDiet(row.diet_preference, row.diet_schedule, date, row.diet_override);
    const menuType = effectiveDiet === 'Non-Veg' ? 'non_veg' : 'veg';
    const menu = menuMap.get(`${menuType}-${row.meal_type}`);
    const defaultItems = menu?.items || [];
    const altItems = menu?.alt_items || [];
    const hasAlternative = altItems.length > 0;
    const mealChoice = ((row.meal_choice || row.sel_meal_choice || 'default') === 'alternative' && hasAlternative
      ? 'alternative'
      : 'default') as MealChoice;
    const altTitle = menu?.alt_title || 'Alternative Meal';

    return {
      ...row,
      diet_schedule: row.diet_schedule || {},
      effective_diet: effectiveDiet,
      meal_choice: mealChoice,
      meal_choice_overridden_by_admin: Boolean(row.meal_choice_overridden_by_admin || row.sel_admin_override),
      box_return_status: (row.box_return_status || 'pending') as BoxReturnStatus,
      has_alternative: hasAlternative,
      alt_title: altTitle,
      default_items: defaultItems,
      alt_items: altItems,
      selected_meal_label: mealChoice === 'alternative' ? `Alternative: ${altTitle}` : 'Default Meal',
      selected_meal_items: mealChoice === 'alternative' ? altItems : defaultItems,
    };
  });
}
