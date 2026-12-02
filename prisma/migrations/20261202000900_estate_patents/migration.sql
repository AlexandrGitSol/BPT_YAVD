CREATE TABLE estate_patent_versions (
 id uuid PRIMARY KEY, patent_id uuid NOT NULL, session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 corporation_id uuid NOT NULL REFERENCES corporations(id), estate_id uuid REFERENCES estates(id), category text NOT NULL,
 name text NOT NULL, description text NOT NULL, bonus integer NOT NULL CHECK(bonus BETWEEN 0 AND 100),
 active boolean NOT NULL, effective_quarter integer NOT NULL, last_quarter integer, actor text NOT NULL,
 version integer NOT NULL, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(patent_id,version)
);
CREATE INDEX estate_patent_versions_session_id_idx ON estate_patent_versions(session_id);
