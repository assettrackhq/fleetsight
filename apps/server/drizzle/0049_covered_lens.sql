-- A covered lens is one event type: camera_obstructed becomes lens_blocked in every stored value that
-- names a type. Those are the events, the alerts and what their firings recorded, the letters' own
-- names, each person's types and mutes, the moments a queued batch still owes the alerts, and a `type`
-- condition or an `only.type` narrowing in a saved report, a screen, a screen's link or a unit view,
-- with the same values in the trash, which gives a record back as it was stored. Where both names are
-- held, in a list, as keys of a map or as mutes of one unit, the lens_blocked one is kept. A queued
-- batch itself is left alone: ingest renames the type each time it applies one.
-- Records an alert graded take the mark reports read severity by, `detail.byAlert`.
-- Every table here carries an org_id: without the role the updates would change no row and report
-- nothing. It is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
CREATE FUNCTION pg_temp.event_names(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF j = '"camera_obstructed"'::jsonb THEN
    RETURN '"lens_blocked"'::jsonb;
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN (SELECT coalesce(jsonb_agg(pg_temp.event_names(v) ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(j) WITH ORDINALITY AS a(v, n)
      WHERE NOT (v = '"camera_obstructed"'::jsonb AND j @> '["lens_blocked"]'::jsonb));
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
CREATE FUNCTION pg_temp.alert_trigger(j jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN j ->> 'kind' = 'event' AND j ? 'types'
    THEN jsonb_set(j, '{types}', pg_temp.event_names(j -> 'types')) ELSE j END
$$;--> statement-breakpoint
CREATE FUNCTION pg_temp.notifying(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_typeof(j -> 'types') = 'array' THEN
    j := jsonb_set(j, '{types}', pg_temp.event_names(j -> 'types'));
  END IF;
  IF jsonb_typeof(j -> 'mutes') = 'array' THEN
    j := jsonb_set(j, '{mutes}', (
      SELECT coalesce(jsonb_agg(CASE WHEN m ->> 'type' = 'camera_obstructed'
          THEN jsonb_set(m, '{type}', '"lens_blocked"') ELSE m END ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(j -> 'mutes') WITH ORDINALITY AS a(m, n)
      WHERE (m ->> 'type' = 'camera_obstructed' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(j -> 'mutes') AS b(o)
        WHERE o ->> 'type' = 'lens_blocked' AND o ->> 'unitId' IS NOT DISTINCT FROM m ->> 'unitId'))
        IS NOT TRUE));
  END IF;
  RETURN j;
END
$$;--> statement-breakpoint
CREATE FUNCTION pg_temp.trash_row(t text, r jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(CASE t
    WHEN 'alert' THEN jsonb_set(r, '{trigger}', pg_temp.alert_trigger(r -> 'trigger'))
    WHEN 'user' THEN jsonb_set(r, '{notifying}', pg_temp.notifying(r -> 'notifying'))
    WHEN 'saved_report' THEN jsonb_set(r, '{query}', pg_temp.event_filters(r -> 'query'))
    WHEN 'dashboard' THEN jsonb_set(r, '{definition}', pg_temp.event_filters(r -> 'definition'))
    WHEN 'dashboard_share' THEN jsonb_set(
      jsonb_set(r, '{taken}', pg_temp.event_filters(r -> 'taken')),
      '{over}', pg_temp.event_filters(r -> 'over'))
  END, r)
$$;--> statement-breakpoint
UPDATE "event" SET "type" = 'lens_blocked' WHERE "type" = 'camera_obstructed';--> statement-breakpoint
UPDATE "event" SET "detail" = "detail" || '{"byAlert": true}'::jsonb
  WHERE "source" = 'alert' OR "detail" ? 'cameraSeverity' OR "id" IN (
    SELECT "result" ->> 'eventId' FROM "alert_action"
    WHERE "kind" = 'task' AND "result" ? 'eventId');--> statement-breakpoint
UPDATE "alert" SET "trigger" = pg_temp.alert_trigger("trigger")
  WHERE "trigger"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "alert_firing" SET "trigger" = jsonb_set("trigger", '{type}', '"lens_blocked"')
  WHERE "trigger" ->> 'type' = 'camera_obstructed';--> statement-breakpoint
UPDATE "alert_action" SET "result" = jsonb_set("result", '{alarm,type}', '"lens_blocked"')
  WHERE "result" #>> '{alarm,type}' = 'camera_obstructed';--> statement-breakpoint
UPDATE "setting" SET "value" = jsonb_set("value", '{names}',
    jsonb_build_object('lens_blocked', "value" #> '{names,camera_obstructed}')
      || (("value" -> 'names') - 'camera_obstructed'))
  WHERE "key" = 'letters' AND "value" -> 'names' ? 'camera_obstructed';--> statement-breakpoint
UPDATE "setting" SET "value" = pg_temp.event_filters("value")
  WHERE "key" = 'unitViews' AND "value"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "user" SET "notifying" = pg_temp.notifying("notifying")
  WHERE "notifying"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "batch_queue" SET "owed" = jsonb_set("owed", '{moments}', (
    SELECT jsonb_agg(CASE WHEN m ->> 'kind' = 'event' AND m ->> 'type' = 'camera_obstructed'
      THEN jsonb_set(m, '{type}', '"lens_blocked"') ELSE m END ORDER BY n)
    FROM jsonb_array_elements("owed" -> 'moments') WITH ORDINALITY AS a(m, n)))
  WHERE "owed" -> 'moments' @> '[{"kind": "event", "type": "camera_obstructed"}]';--> statement-breakpoint
UPDATE "saved_report" SET "query" = pg_temp.event_filters("query")
  WHERE "query"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "dashboard" SET "definition" = pg_temp.event_filters("definition")
  WHERE "definition"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "dashboard_share" SET "taken" = pg_temp.event_filters("taken")
  WHERE "taken"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "dashboard_share" SET "over" = pg_temp.event_filters("over")
  WHERE "over"::text ~ '"camera_obstructed"';--> statement-breakpoint
UPDATE "trash" SET "rows" = (
    SELECT jsonb_object_agg(t, CASE WHEN jsonb_typeof(list) = 'array' THEN (
        SELECT coalesce(jsonb_agg(pg_temp.trash_row(t, r) ORDER BY n), '[]'::jsonb)
        FROM jsonb_array_elements(list) WITH ORDINALITY AS a(r, n)) ELSE list END)
    FROM jsonb_each("rows") AS e(t, list))
  WHERE "kind" IN ('alert', 'dashboard', 'saved_report', 'person')
    AND "rows"::text ~ '"camera_obstructed"';--> statement-breakpoint
DROP FUNCTION pg_temp.trash_row(text, jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.notifying(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.alert_trigger(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.event_filters(jsonb);--> statement-breakpoint
DROP FUNCTION pg_temp.event_names(jsonb);--> statement-breakpoint
RESET ROLE;
