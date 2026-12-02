CREATE FUNCTION skyline_negotiations_valid(cycles INTEGER[], total INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT cardinality(cycles) <= total - 1
    AND NOT EXISTS (SELECT 1 FROM unnest(cycles) AS cycle WHERE cycle < 1 OR cycle >= total)
    AND (SELECT count(DISTINCT cycle) = count(*) FROM unnest(cycles) AS cycle);
$$;

ALTER TABLE game_sessions DROP CONSTRAINT game_sessions_negotiations_valid;
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_negotiations_valid
  CHECK (skyline_negotiations_valid(negotiation_after_cycles, total_quarters));
