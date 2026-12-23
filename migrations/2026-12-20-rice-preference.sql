-- Existing customers remain unset until an admin selects a preference.
ALTER TABLE users ADD COLUMN IF NOT EXISTS rice_quantity integer;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_rice_quantity_check;
ALTER TABLE users ADD CONSTRAINT users_rice_quantity_check CHECK (rice_quantity IS NULL OR rice_quantity IN (0, 300, 500));
