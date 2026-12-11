ALTER TABLE "invite" DROP CONSTRAINT "invite_created_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "invite" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "camera_health_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_type" ON "event" USING btree ("org_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_group_name" ON "unit_group" USING btree ("org_id",lower("name"));