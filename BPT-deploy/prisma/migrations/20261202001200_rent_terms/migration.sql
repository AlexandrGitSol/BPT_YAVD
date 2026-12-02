ALTER TABLE estates ADD COLUMN installment integer NOT NULL DEFAULT 0, ADD COLUMN prepaid_quarter integer;
ALTER TABLE estate_orders ADD COLUMN per_cycle boolean NOT NULL DEFAULT false, ADD COLUMN recipient_id uuid REFERENCES corporations(id) ON DELETE SET NULL;
