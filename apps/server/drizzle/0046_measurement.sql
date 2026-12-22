-- The units one person reads in replace the organisation's distance setting. A person in an
-- organisation that showed miles keeps reading miles; every other person reads the plain metric set.
-- Both tables carry an org_id, so the role has to be raised past row-level security for the read
-- and write to see any row. The role is reset at the end: the migrator runs every pending file in
-- one transaction.
ALTER TABLE "user" ADD COLUMN "measurement" jsonb;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "user" u SET "measurement" = '{"speed":"mph","distance":"mi","volume":"l","temperature":"c"}'::jsonb
  FROM "setting" s
  WHERE s."org_id" = u."org_id" AND s."key" = 'distance' AND s."value" = to_jsonb('mi'::text);--> statement-breakpoint
DELETE FROM "setting" WHERE "key" = 'distance';--> statement-breakpoint
RESET ROLE;
