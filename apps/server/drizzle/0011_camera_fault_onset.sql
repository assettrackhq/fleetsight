ALTER TABLE "vehicle" ADD COLUMN "camera_sd_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "camera_obstructed_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "camera_lost_since" jsonb DEFAULT '{}'::jsonb NOT NULL;