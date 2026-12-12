-- A camera off the air is attention however long ago it was last heard: the not_working status is
-- gone. A saved report or dashboard that filters on it, and a snapshot link that answered with it,
-- now name attention. The token is the camera status's own and appears in no other stored value.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "saved_report" SET "query" = replace("query"::text, '"not_working"', '"attention"')::jsonb
  WHERE "query"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard" SET "definition" = replace("definition"::text, '"not_working"', '"attention"')::jsonb
  WHERE "definition"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard_share" SET "taken" = replace("taken"::text, '"not_working"', '"attention"')::jsonb
  WHERE "taken"::text LIKE '%"not\_working"%';--> statement-breakpoint
UPDATE "dashboard_share" SET "over" = replace("over"::text, '"not_working"', '"attention"')::jsonb
  WHERE "over"::text LIKE '%"not\_working"%';--> statement-breakpoint
RESET ROLE;
