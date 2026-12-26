ALTER TABLE "unit_command" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_command" ADD COLUMN "removed_by_name" text;--> statement-breakpoint
-- Commands no longer expire. A waiting command, or one still without its answer, whose date is past
-- had expired under the rule it was sent with, only the sweep had not said so yet: it is closed and
-- not sent late. The rest go on with no date. The trash keeps the commands of a deleted unit and
-- gives them back as stored, so the same is done there.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "unit_command" SET "state" = 'expired'
  WHERE "state" IN ('queued', 'sent') AND "expires_at" <= now();--> statement-breakpoint
UPDATE "unit_command" SET "expires_at" = NULL WHERE "state" IN ('queued', 'sent');--> statement-breakpoint
UPDATE "trash" SET "rows" = jsonb_set("rows", '{unit_command}', (
    SELECT jsonb_agg(CASE
        WHEN c ->> 'state' NOT IN ('queued', 'sent') THEN c
        WHEN (c ->> 'expires_at')::timestamptz <= now() THEN c || '{"state": "expired"}'::jsonb
        ELSE c || '{"expires_at": null}'::jsonb
      END ORDER BY n)
    FROM jsonb_array_elements("rows" -> 'unit_command') WITH ORDINALITY AS a(c, n)))
  WHERE "kind" = 'vehicle' AND jsonb_array_length("rows" -> 'unit_command') > 0;--> statement-breakpoint
RESET ROLE;
