// All callers supply SQL identifiers or parameter placeholders, never request text.
// Sum overlapping plans. Only extend the latest ending plan when no plan covers the day.
type Day = '$1' | '$2' | '$4' | 'days.day' | 'dd.date';
export function planQuantities(date: Day, client?: '$1' | '$2' | 'dd.client_id') {
  return `SELECT s.client_id, m.meal_type,
          COALESCE(
            SUM(m.qty) FILTER (WHERE s.end_date >= ${date}),
            (array_agg(m.qty ORDER BY s.end_date DESC, s.created_at DESC, s.id DESC))[1]
          )::int AS plan_qty
    FROM subscriptions s
    CROSS JOIN LATERAL (VALUES
      ('Breakfast', s.subscribe_breakfast, s.breakfast_qty),
      ('Lunch', s.subscribe_lunch, s.lunch_qty),
      ('Dinner', s.subscribe_dinner, s.dinner_qty)
    ) m(meal_type, enabled, qty)
    WHERE s.status = 'active' AND s.start_date <= ${date}::date AND m.enabled
      ${client ? `AND s.client_id = ${client}` : ''}
      AND (s.end_date >= ${date}::date OR (
        SELECT COUNT(*) FROM skip_requests sr
        WHERE sr.client_id = s.client_id AND sr.meal_type = m.meal_type
          AND sr.status = 'approved' AND sr.date >= s.start_date AND sr.date < ${date}::date
      ) >= (
        (${date}::date - s.end_date)
        - ((${date}::date - s.end_date + EXTRACT(DOW FROM s.end_date)::int) / 7)
      ))
    GROUP BY s.client_id, m.meal_type`;
}

export function quantityJoin(date: Day, client?: '$1' | '$2' | 'dd.client_id') {
  return `LEFT JOIN LATERAL (${planQuantities(date, client)}) qty
    ON qty.client_id = dd.client_id AND qty.meal_type = dd.meal_type`;
}

// Pre-migration deliveries have no snapshot. Use a recorded override if available.
export const deliveredBoxes = 'COALESCE(delivered_qty, meal_qty_override, 1)';
export const returnedBoxes = `COALESCE(returned_qty, CASE WHEN box_return_status = 'returned' THEN ${deliveredBoxes} ELSE 0 END)`;
export const quantityColumns = `
  COALESCE(qty.plan_qty, 1) AS plan_qty,
  CASE WHEN dd.status = 'skipped' THEN 0
       WHEN dd.status = 'delivered' THEN COALESCE(dd.delivered_qty, dd.meal_qty_override, 1)
       ELSE COALESCE(dd.meal_qty_override, qty.plan_qty, 1)
  END AS meal_qty`;
