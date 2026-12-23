ALTER TABLE "event" ADD COLUMN "weather_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "temperature_c" double precision;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "precipitation_mm" double precision;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "ice_risk" boolean;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "weather_source" text;