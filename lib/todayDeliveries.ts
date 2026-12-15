import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { addServiceDays } from '@/lib/dateUtils';
import { getWeekdayNameIST, resolveEffectiveDiet } from '@/lib/mealCutoff';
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
  assigned_at: string | null;
  delivered_at: string | null;
  delivery_note: string | null;
  meal_choice: MealChoice;
  meal_choice_overridden_by_admin: boolean;
  meal_qty: number;
  box_return_status: BoxReturnStatus;
  box_return_updated_at: string | null;
  has_alternative: boolean;
  alt_title: string;
  default_items: string[];
  alt_items: string[];
  selected_meal_label: string;
  selected_meal_items: string[];
}

export async function syncAndFetchTodayDeliveries(date: string): Promise<EnrichedTodayDelivery[]> {
  const dayOfWeek = new Date(`${date}T12:00:00+05:30`).getDay();
  if (dayOfWeek === 0) {
    return [];
  }

  const db = await pool.connect();
  try {
    await db.query('BEGIN');

    const clients = await db.query(
      `SELECT
         u.id, u.name,
         sl.start_date as lunch_start, sl.end_date as lunch_end, (sl.id IS NOT NULL) as subscribe_lunch,
         sd.start_date as dinner_start, sd.end_date as dinner_end, (sd.id IS NOT NULL) as subscribe_dinner,
         sb.start_date as bfast_start, sb.end_date as bfast_end, (sb.id IS NOT NULL) as subscribe_breakfast
       FROM users u
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_lunch = true
         ORDER BY created_at DESC LIMIT 1
       ) sl ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_dinner = true
         ORDER BY created_at DESC LIMIT 1
       ) sd ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND start_date <= $1 AND status = 'active' AND subscribe_breakfast = true
         ORDER BY created_at DESC LIMIT 1
       ) sb ON true
       WHERE u.role = 'client'
         AND u.is_active = true
         AND (sl.id IS NOT NULL OR sd.id IS NOT NULL OR sb.id IS NOT NULL)`,
      [date]
    );

    const skipCounts = await db.query(
      `SELECT sr.client_id, sr.meal_type, COUNT(*) as skips
       FROM skip_requests sr
       JOIN LATERAL (
         SELECT start_date FROM subscriptions
         WHERE client_id = sr.client_id AND start_date <= $1 AND status = 'active'
           AND (
             (sr.meal_type = 'Lunch' AND subscribe_lunch = true) OR
             (sr.meal_type = 'Dinner' AND subscribe_dinner = true) OR
             (sr.meal_type = 'Breakfast' AND subscribe_breakfast = true)
           )
         ORDER BY created_at DESC LIMIT 1
       ) s ON true
       WHERE sr.status = 'approved' AND sr.date >= s.start_date
       GROUP BY sr.client_id, sr.meal_type`,
      [date]
    );

    const skipsMap = new Map<string, number>();
    for (const row of skipCounts.rows) {
      skipsMap.set(`${row.client_id}-${row.meal_type}`, parseInt(row.skips, 10));
    }

    const skipsRes = await db.query(
      `SELECT id, client_id, meal_type FROM skip_requests WHERE date = $1 AND status = 'approved'`,
      [date]
    );
    const approvedSkips = new Map<string, string>();
    for (const row of skipsRes.rows) {
      approvedSkips.set(`${row.client_id}-${row.meal_type}`, row.id);
    }

    const mealSelRes = await db.query(
      `SELECT client_id, meal_type, meal_choice, is_admin_override
       FROM client_meal_selections WHERE date = $1`,
      [date]
    );
    const mealSelMap = new Map<string, { meal_choice: string; is_admin_override: boolean }>();
    for (const row of mealSelRes.rows) {
      mealSelMap.set(`${row.client_id}-${row.meal_type}`, row);
    }

    const activePairs: { client_id: string; meal_type: string; skipId: string | null }[] = [];
    for (const c of clients.rows) {
      const checkMeal = (meal: string, subscribed: boolean, endStr: string | null) => {
        if (subscribed && endStr) {
          const baseEnd = new Date(endStr);
          const skips = skipsMap.get(`${c.id}-${meal}`) || 0;
          const adjustedEnd = addServiceDays(baseEnd, skips);
          if (new Date(date) <= adjustedEnd) {
            const skipId = approvedSkips.get(`${c.id}-${meal}`) || null;
            activePairs.push({ client_id: c.id, meal_type: meal, skipId });
          }
        }
      };

      checkMeal('Breakfast', c.subscribe_breakfast === true, c.bfast_end);
      checkMeal('Lunch', c.subscribe_lunch === true, c.lunch_end);
      checkMeal('Dinner', c.subscribe_dinner === true, c.dinner_end);
    }

    if (activePairs.length > 0) {
      const insertValues: unknown[] = [];
      let placeholderIdx = 1;
      const insertParts: string[] = [];

      for (const pair of activePairs) {
        const status = pair.skipId ? 'skipped' : 'pending';
        const deliveryId = `del_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const sel = mealSelMap.get(`${pair.client_id}-${pair.meal_type}`);
        const mealChoice = sel?.meal_choice || 'default';
        const isOverride = Boolean(sel?.is_admin_override);

        insertParts.push(
          `($${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++}, $${placeholderIdx++})`
        );
        insertValues.push(deliveryId, pair.client_id, date, pair.meal_type, status, pair.skipId, mealChoice, isOverride);
      }

      await db.query(
        `INSERT INTO daily_deliveries (id, client_id, date, meal_type, status, skip_request_id, meal_choice, meal_choice_overridden_by_admin)
         VALUES ${insertParts.join(', ')}
         ON CONFLICT (client_id, date, meal_type) DO NOTHING`,
        insertValues
      );
    }

    const activeKeys = new Set(activePairs.map((pair) => `${pair.client_id}-${pair.meal_type}`));
    const existing = await db.query(
      `SELECT id, client_id, meal_type FROM daily_deliveries
       WHERE date = $1 AND status IN ('pending', 'assigned', 'skipped')`,
      [date]
    );
    const idsToDelete = existing.rows
      .filter((row) => !activeKeys.has(`${row.client_id}-${row.meal_type}`))
      .map((row) => row.id);

    if (idsToDelete.length > 0) {
      await db.query(`DELETE FROM daily_deliveries WHERE id = ANY($1)`, [idsToDelete]);
    }

    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }

  const weekday = getWeekdayNameIST(date);
  const [deliveriesRes, menuRes, activeSubsRes] = await Promise.all([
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
              dp.name as delivery_person_name,
              sr.status as skip_status,
              sr.id as skip_req_id,
              cms.meal_choice as sel_meal_choice,
              cms.is_admin_override as sel_admin_override
       FROM daily_deliveries dd
       JOIN users u ON u.id = dd.client_id
       LEFT JOIN users dp ON dp.id = dd.delivery_person_id
       LEFT JOIN skip_requests sr ON sr.client_id = dd.client_id
         AND sr.date = dd.date AND sr.meal_type = dd.meal_type AND sr.status = 'pending'
       LEFT JOIN client_meal_selections cms ON cms.client_id = dd.client_id
         AND cms.date = dd.date AND cms.meal_type = dd.meal_type
       WHERE dd.date = $1
       ORDER BY u.pincode ASC NULLS LAST, u.location ASC, u.name ASC, dd.meal_type ASC`,
      [date]
    ),
    pool.query(
      `SELECT menu_type, meal_type, items, alt_title, alt_items
       FROM weekly_menu
       WHERE day_of_week = $1`,
      [weekday]
    ),
    pool.query(
      `SELECT client_id, subscribe_breakfast, subscribe_lunch, subscribe_dinner,
              COALESCE(breakfast_qty, 1) AS breakfast_qty,
              COALESCE(lunch_qty, 1) AS lunch_qty,
              COALESCE(dinner_qty, 1) AS dinner_qty
       FROM subscriptions
       WHERE status = 'active' AND start_date <= $1 AND end_date >= $1`,
      [date]
    ),
  ]);

  const qtyMap = new Map<string, number>();
  for (const s of activeSubsRes.rows) {
    if (s.subscribe_breakfast) qtyMap.set(`${s.client_id}-Breakfast`, (qtyMap.get(`${s.client_id}-Breakfast`) || 0) + Number(s.breakfast_qty || 1));
    if (s.subscribe_lunch) qtyMap.set(`${s.client_id}-Lunch`, (qtyMap.get(`${s.client_id}-Lunch`) || 0) + Number(s.lunch_qty || 1));
    if (s.subscribe_dinner) qtyMap.set(`${s.client_id}-Dinner`, (qtyMap.get(`${s.client_id}-Dinner`) || 0) + Number(s.dinner_qty || 1));
  }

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
      meal_qty: Math.max(1, qtyMap.get(`${row.client_id}-${row.meal_type}`) || 1),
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
