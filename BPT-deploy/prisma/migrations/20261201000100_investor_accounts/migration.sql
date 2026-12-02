CREATE TABLE investor_accounts (
  session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  number integer NOT NULL CHECK (number BETWEEN 1 AND 10),
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  PRIMARY KEY (session_id, number)
);
INSERT INTO investor_accounts (session_id, number)
SELECT id, n FROM game_sessions CROSS JOIN generate_series(1,10) AS n;
CREATE TABLE investor_payments (
  session_id uuid NOT NULL,
  number integer NOT NULL,
  quarter integer NOT NULL CHECK (quarter > 0),
  amount integer NOT NULL CHECK (amount >= 0),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (session_id, number, quarter),
  FOREIGN KEY (session_id, number) REFERENCES investor_accounts(session_id, number) ON DELETE CASCADE
);

ALTER TABLE join_credentials ADD COLUMN slot integer NOT NULL DEFAULT 1;
ALTER TABLE service_sessions ADD COLUMN slot integer NOT NULL DEFAULT 1;
DROP INDEX service_sessions_game_session_id_service_role_key;
CREATE UNIQUE INDEX service_sessions_game_session_id_service_role_slot_key ON service_sessions(game_session_id, service_role, slot);
ALTER TABLE investment_deals ALTER COLUMN investor_team_id DROP NOT NULL, ADD COLUMN investor_number integer;
ALTER TABLE investment_deals ADD CHECK ((investor_number IS NULL) <> (investor_team_id IS NULL));
ALTER TABLE investment_deals ADD FOREIGN KEY (session_id, investor_number) REFERENCES investor_accounts(session_id, number);
