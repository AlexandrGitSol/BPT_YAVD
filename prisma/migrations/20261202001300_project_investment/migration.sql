ALTER TABLE investment_deals ADD COLUMN project_id uuid REFERENCES assignments(id) ON DELETE SET NULL;
