-- ================================================================
-- ARUSUVAI — Client-Requested Features Migration (Dec 2026)
-- Idempotent migration: apply to STAGING first, verify, then PROD.
-- ================================================================

-- 1. Users: support 'Mix & Match' diet preference + Mon–Sat weekday diet schedule
ALTER TABLE users
  ALTER COLUMN diet_preference TYPE VARCHAR(30);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS diet_schedule JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Location fares: support pincode lookup for customer onboarding
ALTER TABLE location_fares
  ADD COLUMN IF NOT EXISTS pincode VARCHAR(20);

-- 3. Weekly menu: support is_veg_override, alternative complete meal, and Saturday
ALTER TABLE weekly_menu
  ADD COLUMN IF NOT EXISTS is_veg_override BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS alt_title VARCHAR(120) DEFAULT '',
  ADD COLUMN IF NOT EXISTS alt_items TEXT[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'weekly_menu_day_of_week_check'
  ) THEN
    ALTER TABLE weekly_menu DROP CONSTRAINT weekly_menu_day_of_week_check;
  END IF;
  ALTER TABLE weekly_menu
    ADD CONSTRAINT weekly_menu_day_of_week_check
    CHECK (day_of_week IN ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'));

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'weekly_menu_meal_type_check'
  ) THEN
    ALTER TABLE weekly_menu DROP CONSTRAINT weekly_menu_meal_type_check;
  END IF;
  ALTER TABLE weekly_menu
    ADD CONSTRAINT weekly_menu_meal_type_check
    CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner'));
END $$;

-- 3b. Payments: admin payment proof upload & details (no user-side payment)
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(40) DEFAULT 'UPI',
  ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(120),
  ADD COLUMN IF NOT EXISTS payment_notes TEXT,
  ADD COLUMN IF NOT EXISTS proof_image TEXT,
  ADD COLUMN IF NOT EXISTS paid_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL;

-- 4. Site settings & subscription_packages (ensure present on staging too)
CREATE TABLE IF NOT EXISTS site_settings (
  setting_key   VARCHAR(100) PRIMARY KEY,
  setting_value TEXT         NOT NULL DEFAULT '',
  updated_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscription_packages (
  id              VARCHAR(50) PRIMARY KEY,
  name            VARCHAR(120) NOT NULL,
  days            INTEGER NOT NULL,
  meal_type       VARCHAR(50) NOT NULL,
  diet_type       VARCHAR(30) NOT NULL,
  price           NUMERIC(10,2) NOT NULL,
  is_public       BOOLEAN NOT NULL DEFAULT false,
  features        JSONB NOT NULL DEFAULT '[]'::jsonb,
  whatsapp_number VARCHAR(30) DEFAULT '',
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Daily deliveries: diet_override, meal_choice, admin override flag, box return tracking
ALTER TABLE daily_deliveries
  ADD COLUMN IF NOT EXISTS diet_override VARCHAR(20),
  ADD COLUMN IF NOT EXISTS meal_choice VARCHAR(20) NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS meal_choice_overridden_by_admin BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS meal_choice_updated_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS box_return_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS box_return_updated_at TIMESTAMP WITH TIME ZONE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliveries_meal_choice_check'
  ) THEN
    ALTER TABLE daily_deliveries
      ADD CONSTRAINT daily_deliveries_meal_choice_check
      CHECK (meal_choice IN ('default', 'alternative'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliveries_box_return_check'
  ) THEN
    ALTER TABLE daily_deliveries
      ADD CONSTRAINT daily_deliveries_box_return_check
      CHECK (box_return_status IN ('returned', 'not_returned', 'pending'));
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliveries_meal_type_check'
  ) THEN
    ALTER TABLE daily_deliveries DROP CONSTRAINT daily_deliveries_meal_type_check;
  END IF;
  ALTER TABLE daily_deliveries
    ADD CONSTRAINT daily_deliveries_meal_type_check
    CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner'));

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'skip_requests_meal_type_check'
  ) THEN
    ALTER TABLE skip_requests DROP CONSTRAINT skip_requests_meal_type_check;
  END IF;
  ALTER TABLE skip_requests
    ADD CONSTRAINT skip_requests_meal_type_check
    CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner'));
END $$;

-- 6. Client meal selections (stores client/admin meal choices for today & upcoming dates)
CREATE TABLE IF NOT EXISTS client_meal_selections (
  id                VARCHAR(50) PRIMARY KEY,
  client_id         VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date              DATE        NOT NULL,
  meal_type         VARCHAR(20) NOT NULL CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner')),
  meal_choice       VARCHAR(20) NOT NULL CHECK (meal_choice IN ('default', 'alternative')),
  is_admin_override BOOLEAN     NOT NULL DEFAULT false,
  updated_by        VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
  updated_at        TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  CONSTRAINT unique_meal_selection UNIQUE (client_id, date, meal_type)
);

CREATE INDEX IF NOT EXISTS idx_meal_sel_client_date ON client_meal_selections(client_id, date);

-- 7. Customer onboarding requests (self-serve location, food preference, Mon–Sat Veg/Non-Veg days)
CREATE TABLE IF NOT EXISTS onboarding_requests (
  id                   VARCHAR(50) PRIMARY KEY,
  name                 VARCHAR(100) NOT NULL,
  phone_number         VARCHAR(20) NOT NULL,
  location             VARCHAR(255) NOT NULL,
  pincode              VARCHAR(20) NOT NULL,
  address_line         TEXT,
  gmap_link            TEXT,
  delivery_note        TEXT,
  diet_preference      VARCHAR(30) NOT NULL DEFAULT 'Veg',
  diet_schedule        JSONB NOT NULL DEFAULT '{}'::jsonb,
  meal_types           TEXT[] NOT NULL DEFAULT ARRAY['Lunch'],
  package_id           VARCHAR(50),
  package_name         VARCHAR(120),
  estimated_amount     NUMERIC(10,2),
  delivery_charge      NUMERIC(10,2) DEFAULT 0,
  preferred_start_date DATE,
  status               VARCHAR(20) NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected')),
  created_user_id      VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by          VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at          TIMESTAMP WITH TIME ZONE,
  created_at           TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_onboarding_status ON onboarding_requests(status, created_at DESC);
