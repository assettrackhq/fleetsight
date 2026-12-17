ALTER TABLE "event" DROP CONSTRAINT "event_key_unique";--> statement-breakpoint
ALTER TABLE "media" DROP CONSTRAINT "media_key_unique";--> statement-breakpoint
ALTER TABLE "sensor_change" DROP CONSTRAINT "sensor_change_ident_key_at_pk";--> statement-breakpoint
ALTER TABLE "telemetry" DROP CONSTRAINT "telemetry_ident_at_pk";--> statement-breakpoint
ALTER TABLE "sensor_change" ADD CONSTRAINT "sensor_change_ident_key_at_org_id_pk" PRIMARY KEY("ident","key","at","org_id");--> statement-breakpoint
ALTER TABLE "telemetry" ADD CONSTRAINT "telemetry_ident_at_org_id_pk" PRIMARY KEY("ident","at","org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_key" ON "event" USING btree ("org_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "media_key" ON "media" USING btree ("org_id","key");