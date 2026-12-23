-- Apply after a backup and before deploying the payment changes.
-- Existing paid amounts reflect the recorded status, which may require review.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'payments' AND column_name = 'paid_amount') THEN
    ALTER TABLE payments ADD COLUMN paid_amount numeric(10,2) NOT NULL DEFAULT 0;
    UPDATE payments SET paid_amount = COALESCE(amount, 0) WHERE status = 'paid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'payments' AND column_name = 'paid_amount_unverified') THEN
    ALTER TABLE payments ADD COLUMN paid_amount_unverified boolean NOT NULL DEFAULT false;
    UPDATE payments SET paid_amount_unverified = true WHERE status = 'paid' OR proof_image IS NOT NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS payment_receipt_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id varchar(100) NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  paid_amount numeric(10,2) NOT NULL,
  settled_at date,
  payment_method varchar(40),
  payment_reference varchar(120),
  payment_notes text,
  proof_image text,
  paid_by varchar(50) REFERENCES users(id) ON DELETE SET NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE payment_receipt_history ENABLE ROW LEVEL SECURITY;
