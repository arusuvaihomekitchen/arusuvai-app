// All callers join against an existing delivery (dd). Sum overlapping plans.
// On a service day earned by a full skip, use the latest plan's quantity
// when the delivery falls beyond the original subscription dates.
export function quantityJoin(date: '$1' | '$2' | '$4', client?: '$1' | '$2') {
  return `LEFT JOIN (
    SELECT s.client_id, meal.meal_type,
           COALESCE(
             SUM(meal.qty) FILTER (WHERE s.end_date >= ${date}),
             (array_agg(meal.qty ORDER BY s.created_at DESC, s.id DESC))[1]
           )::int AS plan_qty
    FROM subscriptions s
    CROSS JOIN LATERAL (VALUES
      ('Breakfast', s.subscribe_breakfast, s.breakfast_qty),
      ('Lunch', s.subscribe_lunch, s.lunch_qty),
      ('Dinner', s.subscribe_dinner, s.dinner_qty)
    ) meal(meal_type, enabled, qty)
    WHERE s.status = 'active' AND s.start_date <= ${date} AND meal.enabled
      ${client ? `AND s.client_id = ${client}` : ''}
    GROUP BY s.client_id, meal.meal_type
  ) qty ON qty.client_id = dd.client_id AND qty.meal_type = dd.meal_type`;
}

export const quantityColumns = `
  COALESCE(qty.plan_qty, 1) AS plan_qty,
  CASE WHEN dd.status = 'skipped' THEN 0
       ELSE COALESCE(dd.meal_qty_override, qty.plan_qty, 1)
  END AS meal_qty`;
