-- Keys gain an owner and people a first and last name. A key minted before this has no owner, and
-- a key with no owner must not work, so every live one is revoked here: one audit row per
-- organisation says how many, written before the update that changes what it counts.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
ALTER TABLE "api_key" ADD COLUMN "owner_user_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "first_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "last_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_key_owner" ON "api_key" USING btree ("owner_user_id");--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "user" SET "first_name" = split_part("name", ' ', 1),
                  "last_name" = btrim(substr("name", length(split_part("name", ' ', 1)) + 1));--> statement-breakpoint
INSERT INTO "audit" ("org_id", "id", "actor_name", "action", "target", "detail")
  SELECT "org_id", gen_random_uuid()::text, 'migration', 'keys.revoke', '',
         jsonb_build_object('revoked', count(*), 'reason', 'no owner')
  FROM "api_key" WHERE "owner_user_id" IS NULL AND "revoked_at" IS NULL
  GROUP BY "org_id";--> statement-breakpoint
UPDATE "api_key" SET "revoked_at" = now() WHERE "owner_user_id" IS NULL AND "revoked_at" IS NULL;--> statement-breakpoint
RESET ROLE;
