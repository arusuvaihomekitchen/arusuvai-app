-- Apply before deploying installment recording. Existing payments are unchanged.
CREATE TABLE IF NOT EXISTS payment_installments (
  id uuid PRIMARY KEY,
  payment_id varchar(100) NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  payment_method varchar(40),
  payment_reference varchar(120),
  payment_notes text,
  proof_image text,
  recorded_by varchar(50) REFERENCES users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by varchar(50) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_installments_payment_id ON payment_installments(payment_id);
ALTER TABLE payment_installments ENABLE ROW LEVEL SECURITY;
