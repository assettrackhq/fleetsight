CREATE TABLE "device_log" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"event" text NOT NULL,
	"reason" text,
	"detail" text,
	"command" text,
	"rtt_ms" integer,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device_log" ADD CONSTRAINT "device_log_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_log" ADD CONSTRAINT "device_log_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_log_once" ON "device_log" USING btree ("vehicle_id","at","event",coalesce("command", ''));--> statement-breakpoint
CREATE INDEX "device_log_at" ON "device_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "device_log_org" ON "device_log" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "device_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_log" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "device_log" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "device_log" FOR ALL TO fs_system USING (true) WITH CHECK (true);
