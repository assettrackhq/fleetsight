ALTER TABLE "vehicle" ADD COLUMN "sensor_sd" text;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "sensor_sd_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "sensor_covered" jsonb;