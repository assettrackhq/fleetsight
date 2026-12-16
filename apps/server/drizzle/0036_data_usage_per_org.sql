-- Also shipped as a hotfix on 0.2 (0007_data_usage_per_org, stamped right after 0006), so an
-- install may arrive here with the key already widened: both versions are idempotent.
ALTER TABLE "data_usage" DROP CONSTRAINT IF EXISTS "data_usage_ident_day_pk";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'data_usage_org_id_ident_day_pk') THEN
    ALTER TABLE "data_usage" ADD CONSTRAINT "data_usage_org_id_ident_day_pk" PRIMARY KEY ("org_id", "ident", "day");
  END IF;
END $$;
