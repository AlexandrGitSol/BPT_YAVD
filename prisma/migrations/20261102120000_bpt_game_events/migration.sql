ALTER TABLE supply_agreements ADD COLUMN cancellation_reason text;

CREATE TABLE game_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  cycle integer NOT NULL,
  code text NOT NULL,
  status text NOT NULL,
  target_amount integer,
  started_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  tie_ends_at timestamptz,
  recovery_ends_at timestamptz,
  finalist_team_ids uuid[] NOT NULL DEFAULT '{}',
  UNIQUE (session_id, cycle)
);
CREATE INDEX game_events_session_id_idx ON game_events(session_id);

CREATE TABLE game_event_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES game_events(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  amount integer NOT NULL,
  is_tie_bid boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, team_id)
);

CREATE TABLE event_permits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES game_events(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  object_type_id uuid,
  used_at timestamptz
);
CREATE INDEX event_permits_session_object_idx ON event_permits(session_id, object_type_id);
CREATE INDEX event_permits_team_used_idx ON event_permits(team_id, used_at);

CREATE OR REPLACE FUNCTION enforce_bpt_lot_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  max_lots integer;
  extra_lots integer;
  already_built bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.session_id::text || ':' || NEW.object_type_id::text, 0));
  SELECT lot_limit INTO max_lots FROM object_types WHERE id = NEW.object_type_id;
  IF max_lots IS NULL THEN RAISE EXCEPTION 'Unknown building type'; END IF;
  SELECT COUNT(*) INTO extra_lots FROM event_permits
  WHERE session_id = NEW.session_id AND object_type_id = NEW.object_type_id AND used_at IS NOT NULL;
  SELECT COALESCE(SUM(quantity), 0) INTO already_built FROM owned_objects
  WHERE session_id = NEW.session_id AND object_type_id = NEW.object_type_id AND id <> NEW.id;
  IF already_built + NEW.quantity > max_lots + extra_lots THEN
    RAISE EXCEPTION 'Building lot limit exceeded for %', NEW.object_type_id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
