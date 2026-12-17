-- Run this file once before deploying the quantity controls.
-- A null override uses the regular subscription. Full skips still use skip_requests.
BEGIN;

ALTER TABLE daily_deliveries
  ADD COLUMN IF NOT EXISTS meal_qty_override INTEGER CHECK (meal_qty_override > 0);

ALTER TABLE onboarding_requests
  ADD COLUMN IF NOT EXISTS breakfast_qty INTEGER NOT NULL DEFAULT 1 CHECK (breakfast_qty BETWEEN 1 AND 10),
  ADD COLUMN IF NOT EXISTS lunch_qty INTEGER NOT NULL DEFAULT 1 CHECK (lunch_qty BETWEEN 1 AND 10),
  ADD COLUMN IF NOT EXISTS dinner_qty INTEGER NOT NULL DEFAULT 1 CHECK (dinner_qty BETWEEN 1 AND 10);

COMMIT;
