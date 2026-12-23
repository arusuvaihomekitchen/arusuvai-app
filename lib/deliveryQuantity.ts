// All callers supply SQL identifiers or parameter placeholders, never request text.
// Evaluate each plan independently and repay skipped boxes after its base end.
// Older whole-meal skips apply to each plan; newer requests identify a plan.
type Day = '$1' | '$2' | '$4' | 'days.day' | 'dd.date';
export function planSchedule(date: Day, client?: '$1' | '$2' | 'dd.client_id') {
  return `WITH RECURSIVE plans AS (
      SELECT s.id, s.client_id, m.meal_type, m.qty, s.start_date, s.end_date, s.type
      FROM subscriptions s
      CROSS JOIN LATERAL (VALUES
        ('Breakfast', s.subscribe_breakfast, s.breakfast_qty),
        ('Lunch', s.subscribe_lunch, s.lunch_qty),
        ('Dinner', s.subscribe_dinner, s.dinner_qty)
      ) m(meal_type, enabled, qty)
      WHERE s.status = 'active' AND s.start_date <= ${date}::date AND m.enabled
        ${client ? `AND s.client_id = ${client}` : ''}
    ), baseline AS (
      SELECT p.*,
        (p.qty * (SELECT COUNT(*) FROM skip_requests sr
          WHERE sr.client_id = p.client_id AND sr.meal_type = p.meal_type AND sr.status = 'approved'
            AND sr.date BETWEEN p.start_date AND p.end_date AND sr.date < ${date}::date
            AND EXTRACT(DOW FROM sr.date) <> 0)
        + COALESCE((SELECT SUM(ps.skip_qty) FROM plan_skip_requests ps
          WHERE ps.subscription_id = p.id AND ps.meal_type = p.meal_type AND ps.status = 'approved'
            AND ps.date BETWEEN p.start_date AND p.end_date AND ps.date < ${date}::date
            AND EXTRACT(DOW FROM ps.date) <> 0
            AND NOT EXISTS (SELECT 1 FROM skip_requests sr WHERE sr.client_id = p.client_id
              AND sr.meal_type = p.meal_type AND sr.date = ps.date AND sr.status = 'approved')), 0))::int AS owed
      FROM plans p
    ), recovery AS (
      SELECT b.*, b.end_date + 1 AS day, b.owed AS remaining
      FROM baseline b WHERE b.end_date < ${date}::date AND b.owed > 0
      UNION ALL
      SELECT r.id, r.client_id, r.meal_type, r.qty, r.start_date, r.end_date, r.type, r.owed,
        r.day + 1,
        CASE WHEN EXTRACT(DOW FROM r.day) = 0 THEN r.remaining ELSE
          r.remaining - LEAST(r.qty, r.remaining) + CASE
            WHEN EXISTS (SELECT 1 FROM skip_requests sr WHERE sr.client_id = r.client_id
              AND sr.meal_type = r.meal_type AND sr.date = r.day AND sr.status = 'approved')
              THEN LEAST(r.qty, r.remaining)
            ELSE LEAST(LEAST(r.qty, r.remaining), COALESCE((SELECT SUM(ps.skip_qty)::int FROM plan_skip_requests ps
              WHERE ps.subscription_id = r.id AND ps.meal_type = r.meal_type AND ps.date = r.day AND ps.status = 'approved'), 0))
          END END
      FROM recovery r WHERE r.day < ${date}::date AND r.remaining > 0
    )
    SELECT p.id AS subscription_id, p.client_id, p.meal_type, p.qty::int AS plan_qty,
           p.start_date, p.end_date, p.type
    FROM plans p WHERE p.end_date >= ${date}::date AND EXTRACT(DOW FROM ${date}::date) <> 0
    UNION ALL
    SELECT r.id, r.client_id, r.meal_type, LEAST(r.qty, r.remaining)::int,
           r.start_date, r.end_date, r.type
    FROM recovery r WHERE r.day = ${date}::date AND r.remaining > 0 AND EXTRACT(DOW FROM r.day) <> 0`;
}

export function planQuantities(date: Day, client?: '$1' | '$2' | 'dd.client_id') {
  return `SELECT client_id, meal_type, SUM(plan_qty)::int AS plan_qty
    FROM (${planSchedule(date, client)}) scheduled GROUP BY client_id, meal_type`;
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
       ELSE GREATEST(0, COALESCE(dd.meal_qty_override, qty.plan_qty, 1) - COALESCE((
         SELECT SUM(ps.skip_qty)::int FROM plan_skip_requests ps
         WHERE ps.client_id = dd.client_id AND ps.date = dd.date
           AND ps.meal_type = dd.meal_type AND ps.status = 'approved'
       ), 0))
  END AS meal_qty`;
