CREATE TABLE platform_logins (
  session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  login text NOT NULL,
  password_hash text NOT NULL,
  participant_id uuid UNIQUE REFERENCES participants(id) ON DELETE CASCADE,
  credential_id uuid UNIQUE REFERENCES join_credentials(id) ON DELETE CASCADE,
  CHECK ((participant_id IS NULL) <> (credential_id IS NULL)),
  PRIMARY KEY(session_id,login)
);
