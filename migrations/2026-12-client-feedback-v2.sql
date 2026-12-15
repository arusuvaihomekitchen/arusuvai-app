-- ================================================================
-- ARUSUVAI — Client Feedback V2 Migration (Dec 2026)
-- Adds per-meal box quantities (support 2-3 lunches in 1 subscription)
-- and seeds editable default WhatsApp message templates in site_settings.
-- ================================================================

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS breakfast_qty INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lunch_qty INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS dinner_qty INTEGER NOT NULL DEFAULT 1;

INSERT INTO site_settings (setting_key, setting_value)
VALUES
  (
    'whatsapp_reminder_template',
    'Hello {name}, your {plan} subscription has {days} left and is ending on {end_date}. Please contact us for renewal. Thank you - Arusuvai.'
  ),
  (
    'whatsapp_expired_template',
    'Hello {name}, your {plan} subscription ended on {end_date}. Please contact us to renew your plan. Thank you - Arusuvai.'
  ),
  (
    'whatsapp_delivered_template',
    'Hello {name}, your {meal} food from Arusuvai has been delivered! Enjoy your meal.'
  )
ON CONFLICT (setting_key) DO NOTHING;
