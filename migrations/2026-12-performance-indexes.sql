-- Apply separately. Run outside a transaction so existing writes can continue.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_delivery_date_status_meal
  ON daily_deliveries (date, status, meal_type);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_subscription_active_client_created
  ON subscriptions (client_id, created_at DESC, id DESC)
  WHERE status = 'active';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_skip_approved_client_meal_date
  ON skip_requests (client_id, meal_type, date)
  WHERE status = 'approved';

-- The monthly payment lookup already has UNIQUE (client_id, year, month).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_unpaid_subscription_client
  ON payments (subscription_id, client_id)
  WHERE status = 'unpaid';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_meal_selection_date_client_meal
  ON client_meal_selections (date, client_id, meal_type);
