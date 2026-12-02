ALTER TABLE participants ADD COLUMN personal_balance integer NOT NULL DEFAULT 0,
  ADD COLUMN career_level integer NOT NULL DEFAULT 1 CHECK(career_level BETWEEN 1 AND 3),
  ADD COLUMN career_progress integer NOT NULL DEFAULT 0,
  ADD COLUMN profession_code text;
ALTER TABLE interviews ADD COLUMN participant_id uuid REFERENCES participants(id) ON DELETE SET NULL, ADD COLUMN essay text NOT NULL DEFAULT '';
CREATE TABLE career_submissions (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES profession_tasks(id), quarter integer NOT NULL,
  answer text NOT NULL, reward integer NOT NULL CHECK(reward>=0), status text NOT NULL DEFAULT 'PENDING',
  comment text NOT NULL DEFAULT '', created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at timestamp(3), reviewer_id text,
  UNIQUE(participant_id,quarter), UNIQUE(participant_id,task_id)
);
CREATE TABLE personal_entries (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  amount integer NOT NULL, balance_after integer NOT NULL, reason text NOT NULL, operation_key text UNIQUE NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
