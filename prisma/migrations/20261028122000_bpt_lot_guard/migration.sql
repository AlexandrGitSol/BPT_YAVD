CREATE FUNCTION enforce_bpt_lot_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  max_lots integer;
  already_built bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.session_id::text || ':' || NEW.object_type_id::text, 0));
  SELECT lot_limit INTO max_lots FROM object_types WHERE id = NEW.object_type_id;
  IF max_lots IS NULL THEN RAISE EXCEPTION 'Unknown building type'; END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO already_built
  FROM owned_objects
  WHERE session_id = NEW.session_id AND object_type_id = NEW.object_type_id AND id <> NEW.id;
  IF already_built + NEW.quantity > max_lots THEN
    RAISE EXCEPTION 'Building lot limit exceeded for %', NEW.object_type_id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER owned_objects_bpt_lot_guard
BEFORE INSERT OR UPDATE OF session_id, object_type_id, quantity ON owned_objects
FOR EACH ROW EXECUTE FUNCTION enforce_bpt_lot_limit();
