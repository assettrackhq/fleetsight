-- A person's layout names become unique, so saving under a used name replaces in one statement.
-- Two rows under one name are left only by two saves at once; the one saved last is kept.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
DELETE FROM "layout" WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", row_number() OVER (
      PARTITION BY "user_id", "name" ORDER BY "updated_at" DESC, "id" DESC
    ) AS "n" FROM "layout"
  ) AS "twin" WHERE "twin"."n" > 1
);--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
DROP INDEX "layout_user";--> statement-breakpoint
CREATE UNIQUE INDEX "layout_user" ON "layout" USING btree ("user_id","name");
