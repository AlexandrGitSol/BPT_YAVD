CREATE TABLE delegated_sessions (
 id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, parent_hash text NOT NULL, actor text NOT NULL,
 role "ServiceRole" NOT NULL, slot integer NOT NULL, expires_at timestamp(3) NOT NULL, revoked_at timestamp(3)
);
CREATE TABLE delegation_audit (
 id uuid PRIMARY KEY, delegation_id uuid NOT NULL REFERENCES delegated_sessions(id) ON DELETE CASCADE,
 operation text NOT NULL, status integer NOT NULL, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
