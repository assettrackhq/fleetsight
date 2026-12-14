-- Event types take the gateway's wire names, the contract's catalog: harsh_braking is harsh_brake,
-- harsh_acceleration harsh_accel, harsh_cornering harsh_corner and speeding overspeed. Every stored
-- value that names a type moves with it: the cards, the intake filter and its levels, the letters'
-- own names, each person's types and mutes, and a `type` condition or an `only.type` narrowing in a
-- saved report, a screen, a screen's link or a unit view. Where the old name and the new one are
-- both held, in a list or as keys of a map, the new one is kept and the old one dropped.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
CREATE FUNCTION pg_temp.event_name(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE t
    WHEN 'harsh_braking' THEN 'harsh_brake'
    WHEN 'harsh_acceleration' THEN 'harsh_accel'
    WHEN 'harsh_cornering' THEN 'harsh_corner'
    WHEN 'speeding' THEN 'overspeed'
    ELSE t
  END
$$;--> statement-breakpoint
CREATE FUNCTION pg_temp.event_names(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(j) = 'string' THEN
    RETURN to_jsonb(pg_temp.event_name(j #>> '{}'));
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN (SELECT coalesce(jsonb_agg(pg_temp.event_names(v) ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(j) WITH ORDINALITY AS a(v, n)
      WHERE NOT (jsonb_typeof(v) = 'string' AND pg_temp.event_name(v #>> '{}') <> v #>> '{}'
        AND j @> jsonb_build_array(pg_temp.event_name(v #>> '{}'))));
  END IF;
  RETURN j;
END
$$;--> statement-breakpoint
CREATE FUNCTION pg_temp.event_keys(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(j) = 'object' THEN
    RETURN (SELECT coalesce(jsonb_object_agg(pg_temp.event_name(key), value), '{}'::jsonb)
      FROM jsonb_each(j)
      WHERE NOT (pg_temp.event_name(key) <> key AND j ? pg_temp.event_name(key)));
  END IF;
  RETURN j;
END
$$;--> statement-breakpoint
CREATE FUNCTION pg_temp.event_filters(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(j) = 'object' THEN
    RETURN (SELECT coalesce(jsonb_object_agg(key, CASE
        WHEN key = 'value' AND j ->> 'field' = 'type' THEN pg_temp.event_names(value)
        WHEN key = 'only' AND jsonb_typeof(value) = 'object' AND value ? 'type'
          THEN jsonb_set(value, '{type}', pg_temp.event_names(value -> 'type'))
        ELSE pg_temp.event_filters(value)
      END), '{}'::jsonb)
      FROM jsonb_each(j));
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN (SELECT coalesce(jsonb_agg(pg_temp.event_filters(v) ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(j) WITH ORDINALITY AS a(v, n));
  END IF;
  RETURN j;
END
$$;--> statement-breakpoint
UPDATE "event" SET "type" = pg_temp.event_name("type")
  WHERE "type" IN ('harsh_braking', 'harsh_acceleration', 'harsh_cornering', 'speeding');--> statement-breakpoint
UPDATE "setting" SET "value" = jsonb_set("value", '{types}', pg_temp.event_names("value" -> 'types'))
  WHERE "key" = 'intake' AND "value" ? 'types';--> statement-breakpoint
UPDATE "setting" SET "value" = jsonb_set("value", '{levels}', pg_temp.event_keys("value" -> 'levels'))
  WHERE "key" = 'intake' AND "value" ? 'levels';--> statement-breakpoint
UPDATE "setting" SET "value" = jsonb_set("value", '{names}', pg_temp.event_keys("value" -> 'names'))
  WHERE "key" = 'letters' AND "value" ? 'names';--> statement-breakpoint
UPDATE "setting" SET "value" = pg_temp.event_filters("value")
  WHERE "key" = 'unitViews' AND "value"::text ~ '"(harsh_braking|harsh_acceleration|harsh_cornering|speeding)"';--> statement-breakpoint
UPDATE "user" SET "notifying" = jsonb_set("notifying", '{types}', pg_temp.event_names("notifying" -> 'types'))
  WHERE "notifying" ? 'types';--> statement-breakpoint
UPDATE "user" SET "notifying" = jsonb_set("notifying", '{mutes}', (
    SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(m -> 'type') = 'string'
        THEN jsonb_set(m, '{type}', pg_temp.event_names(m -> 'type')) ELSE m END ORDER BY n), '[]'::jsonb)
    FROM jsonb_array_elements("notifying" -> 'mutes') WITH ORDINALITY AS a(m, n)))
  WHERE jsonb_typeof("notifying" -> 'mutes') = 'array';--> statement-breakpoint
UPDATE "saved_report" SET "query" = pg_temp.event_filters("query")
  WHERE "query"::text ~ '"(harsh_braking|harsh_acceleration|harsh_cornering|speeding)"';--> statement-breakpoint
UPDATE "dashboard" SET "definition" = pg_temp.event_filters("definition")
  WHERE "definition"::text ~ '"(harsh_braking|harsh_acceleration|harsh_cornering|speeding)"';--> statement-breakpoint
UPDATE "dashboard_share" SET "taken" = pg_temp.event_filters("taken")
  WHERE "taken"::text ~ '"(harsh_braking|harsh_acceleration|harsh_cornering|speeding)"';--> statement-breakpoint
UPDATE "dashboard_share" SET "over" = pg_temp.event_filters("over")
  WHERE "over"::text ~ '"(harsh_braking|harsh_acceleration|harsh_cornering|speeding)"';--> statement-breakpoint
DROP FUNCTION pg_temp.event_filters(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.event_keys(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.event_names(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.event_name(text);--> statement-breakpoint
RESET ROLE;
