CREATE TABLE account_transfers (
  id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  source text NOT NULL, destination text NOT NULL, amount integer NOT NULL CHECK(amount>0),
  comment text NOT NULL, actor text NOT NULL, quarter integer NOT NULL, operation_key text NOT NULL,
  reversal_of uuid UNIQUE REFERENCES account_transfers(id), created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(session_id,operation_key), CHECK(source<>destination)
);
CREATE INDEX account_transfers_by_source ON account_transfers(session_id,source,created_at);
CREATE INDEX account_transfers_by_destination ON account_transfers(session_id,destination,created_at);
