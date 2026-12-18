-- Apply after 2026-12-meal-quantities.sql and before deploying the new app.
-- Older overrides have no reliable author. Leave them under admin control.
-- Never infer historical delivered quantities from the current subscription.
BEGIN;
ALTER TABLE daily_deliveries
  ADD COLUMN IF NOT EXISTS client_skip_qty integer NOT NULL DEFAULT 0 CHECK (client_skip_qty >= 0),
  ADD COLUMN IF NOT EXISTS delivered_qty integer CHECK (delivered_qty > 0),
  ADD COLUMN IF NOT EXISTS returned_qty integer CHECK (returned_qty >= 0 AND returned_qty <= delivered_qty);

CREATE TABLE IF NOT EXISTS todays_specials (
  id text PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  available_until time,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE todays_specials ENABLE ROW LEVEL SECURITY;
COMMIT;
