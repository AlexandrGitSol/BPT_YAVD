ALTER TABLE corporations ADD COLUMN project_points integer NOT NULL DEFAULT 0;
CREATE TABLE assignments (
  id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('PROJECT','OFFER')), customer text NOT NULL,
  participant_id uuid REFERENCES participants(id) ON DELETE CASCADE,
  corporation_id uuid REFERENCES corporations(id) ON DELETE CASCADE,
  CHECK ((kind='OFFER' AND participant_id IS NOT NULL AND corporation_id IS NULL) OR
         (kind='PROJECT' AND participant_id IS NULL AND corporation_id IS NOT NULL)),
  title text NOT NULL, description text NOT NULL, reward integer NOT NULL CHECK(reward>=0),
  status text NOT NULL, checklist jsonb NOT NULL, comment text NOT NULL DEFAULT '',
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, submitted_at timestamp(3), completed_at timestamp(3),
  operation_key text NOT NULL, UNIQUE(session_id,operation_key)
);
