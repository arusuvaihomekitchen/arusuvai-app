-- Plan-specific requests are kept separately from older whole-meal skips.
CREATE TABLE IF NOT EXISTS plan_skip_requests (
  id uuid PRIMARY KEY,
  client_id varchar(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id varchar(50) NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  date date NOT NULL,
  meal_type varchar(10) NOT NULL CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner')),
  skip_qty integer NOT NULL CHECK (skip_qty > 0),
  status varchar(10) NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by varchar(50) REFERENCES users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by varchar(50) REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  cancelled_by varchar(50) REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  UNIQUE (subscription_id, date, meal_type)
);
CREATE INDEX IF NOT EXISTS idx_plan_skip_client_meal_date
  ON plan_skip_requests(client_id, meal_type, date);
CREATE INDEX IF NOT EXISTS idx_plan_skip_plan_date
  ON plan_skip_requests(subscription_id, meal_type, date) WHERE status = 'approved';
ALTER TABLE plan_skip_requests ENABLE ROW LEVEL SECURITY;
