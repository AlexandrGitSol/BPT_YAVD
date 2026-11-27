ALTER TABLE game_sessions
  ADD COLUMN negotiation_after_cycles INTEGER[] NOT NULL DEFAULT ARRAY[2, 4, 6],
  ADD COLUMN scheduled_events_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_negotiations_valid CHECK (
  cardinality(negotiation_after_cycles) = 3
  AND negotiation_after_cycles[1] BETWEEN 1 AND total_quarters - 1
  AND negotiation_after_cycles[2] BETWEEN 1 AND total_quarters - 1
  AND negotiation_after_cycles[3] BETWEEN 1 AND total_quarters - 1
  AND negotiation_after_cycles[1] <> negotiation_after_cycles[2]
  AND negotiation_after_cycles[1] <> negotiation_after_cycles[3]
  AND negotiation_after_cycles[2] <> negotiation_after_cycles[3]
);
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_scheduled_events_array CHECK (jsonb_typeof(scheduled_events_json) = 'array');

DROP TABLE audit_events;
