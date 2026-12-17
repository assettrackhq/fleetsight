-- Zone names become unique per organisation regardless of case. A name kept twice already keeps
-- its first holder's spelling; each later zone gets the first free " (2)", " (3)" after it, in the
-- order they were made, so the index can be built over every row.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
DO $$
DECLARE
  "twin" record;
  "k" int;
BEGIN
  -- A suffix is taken only when no zone of the organisation holds that name yet, since a zone may
  -- already be called "Depot (2)" beside two called "Depot".
  FOR "twin" IN
    SELECT "id", "org_id", "name" FROM (
      SELECT "id", "org_id", "name", row_number() OVER (
        PARTITION BY "org_id", lower("name") ORDER BY "created_at", "id"
      ) AS "n" FROM "zone"
    ) AS "ranked" WHERE "n" > 1 ORDER BY "org_id", lower("name"), "n"
  LOOP
    "k" := 2;
    WHILE EXISTS (
      SELECT 1 FROM "zone"
      WHERE "org_id" = "twin"."org_id" AND lower("name") = lower("twin"."name" || ' (' || "k" || ')')
    ) LOOP
      "k" := "k" + 1;
    END LOOP;
    UPDATE "zone" SET "name" = "twin"."name" || ' (' || "k" || ')' WHERE "id" = "twin"."id";
  END LOOP;
END $$;--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
CREATE UNIQUE INDEX "zone_name" ON "zone" USING btree ("org_id",lower("name"));
