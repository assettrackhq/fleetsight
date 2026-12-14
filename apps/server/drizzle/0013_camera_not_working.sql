-- A camera off the air is attention however long ago it was last heard: the not_working status is
-- gone. A saved report or dashboard that filters on it, and a snapshot link that answered with it,
-- now name attention. The token is the camera status's own and appears in no other stored value.
-- A list that held both keeps one attention, so a filter on either reads as one choice, not two.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
CREATE FUNCTION pg_temp.camera_attention(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF j = '"not_working"'::jsonb THEN
    RETURN '"attention"'::jsonb;
  ELSIF jsonb_typeof(j) = 'object' THEN
    RETURN (SELECT coalesce(jsonb_object_agg(key, pg_temp.camera_attention(value)), '{}'::jsonb)
      FROM jsonb_each(j));
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN (SELECT coalesce(jsonb_agg(x ORDER BY n), '[]'::jsonb) FROM (
      SELECT x, n, count(*) FILTER (WHERE x = '"attention"'::jsonb) OVER (ORDER BY n) AS seen
      FROM (SELECT pg_temp.camera_attention(value) AS x, n
        FROM jsonb_array_elements(j) WITH ORDINALITY AS a(value, n)) mapped
    ) counted WHERE NOT (j @> '["not_working"]'::jsonb AND x = '"attention"'::jsonb AND seen > 1));
  END IF;
  RETURN j;
END
$$;--> statement-breakpoint
UPDATE "saved_report" SET "query" = pg_temp.camera_attention("query")
  WHERE "query"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard" SET "definition" = pg_temp.camera_attention("definition")
  WHERE "definition"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard_share" SET "taken" = pg_temp.camera_attention("taken")
  WHERE "taken"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard_share" SET "over" = pg_temp.camera_attention("over")
  WHERE "over"::text LIKE '%"not\_working"%';--> statement-breakpoint
DROP FUNCTION pg_temp.camera_attention(jsonb);--> statement-breakpoint
RESET ROLE;
