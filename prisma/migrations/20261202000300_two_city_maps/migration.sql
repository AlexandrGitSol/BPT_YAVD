ALTER TABLE map_tiles ADD COLUMN map_number integer NOT NULL DEFAULT 1;
DROP INDEX map_tiles_session_id_x_y_key;
CREATE FUNCTION bpt_city_plots() RETURNS TABLE (ordinal integer, x integer, y integer) LANGUAGE sql IMMUTABLE AS $$
  SELECT row_number() OVER (ORDER BY r, c)::int, ((19 - width) / 2 + c)::int, (r - 1)::int
  FROM unnest(ARRAY[5,9,12,14,15,16,17,18,19,19,18,17,16,15,14,12,9,5]) WITH ORDINALITY AS widths(width,r)
  CROSS JOIN LATERAL generate_series(0,width-1) AS cols(c)
$$;
-- Retain the identity and ownership of every legacy plot and its placement requests.
WITH old AS (
  SELECT id, row_number() OVER (PARTITION BY session_id ORDER BY y,x) - 1 AS n FROM map_tiles
)
UPDATE map_tiles t SET map_number = (old.n / 250 + 1)::int, x = p.x, y = p.y
FROM old JOIN bpt_city_plots() p ON p.ordinal = old.n % 250 + 1 WHERE t.id = old.id;
CREATE UNIQUE INDEX map_tiles_session_id_map_number_x_y_key ON map_tiles(session_id,map_number,x,y);
CREATE FUNCTION bpt_seed_city_maps(sid uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO map_tiles(id,session_id,map_number,x,y,district)
  SELECT gen_random_uuid(),sid,m,x,y,CASE WHEN y < 9 THEN 'Центр' ELSE 'Промзона' END
  FROM generate_series(1,2) m CROSS JOIN bpt_city_plots()
  ON CONFLICT(session_id,map_number,x,y) DO NOTHING
$$;
SELECT bpt_seed_city_maps(id) FROM game_sessions;
CREATE FUNCTION bpt_init_city_maps() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM bpt_seed_city_maps(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER init_city_maps AFTER INSERT ON game_sessions FOR EACH ROW EXECUTE FUNCTION bpt_init_city_maps();
