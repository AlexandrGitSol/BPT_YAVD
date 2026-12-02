ALTER TABLE estates ADD COLUMN revision integer NOT NULL DEFAULT 0;
ALTER TABLE estate_actions ADD COLUMN before_state jsonb, ADD COLUMN after_revision integer;
