ALTER TABLE "vehicle" ALTER COLUMN "camera_channels" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "protocol" text;