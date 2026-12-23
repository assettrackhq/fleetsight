ALTER TABLE "api_key" ADD COLUMN "countries_seen" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "api_key" ADD COLUMN "notices_due" jsonb DEFAULT '[]'::jsonb NOT NULL;