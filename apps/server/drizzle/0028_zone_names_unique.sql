-- Zone names become unique per organisation regardless of case. A name kept twice already keeps
-- its first holder's spelling; each later zone gets " (2)", " (3)" after it, in the order they
-- were made, so the index can be built over every row.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "zone" SET "name" = "zone"."name" || ' (' || "twin"."n" || ')'
  FROM (
    SELECT "id", row_number() OVER (
      PARTITION BY "org_id", lower("name") ORDER BY "created_at", "id"
    ) AS "n" FROM "zone"
  ) AS "twin"
  WHERE "twin"."id" = "zone"."id" AND "twin"."n" > 1;--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
CREATE UNIQUE INDEX "zone_name" ON "zone" USING btree ("org_id",lower("name"));
