ALTER TABLE "api_key" ADD COLUMN "ranges" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "api_key" ADD COLUMN "countries" jsonb DEFAULT '[]'::jsonb NOT NULL;