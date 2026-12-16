CREATE TABLE "tacho_file" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"size" bigint NOT NULL,
	"file_name" text,
	"source" text NOT NULL,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"downloaded_at" timestamp (3) with time zone,
	"first_day" date,
	"last_day" date,
	"completeness" text NOT NULL,
	"generation" text,
	"card_type" text,
	"signature" text NOT NULL,
	"verifier" text NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"vin" text,
	"plate" text,
	"plate_nation" text,
	"card_number" text,
	"card_nation" text,
	"vehicle_id" text,
	"driver_id" text
);
--> statement-breakpoint
ALTER TABLE "tacho_file" ADD CONSTRAINT "tacho_file_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_file" ADD CONSTRAINT "tacho_file_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_file" ADD CONSTRAINT "tacho_file_driver_id_driver_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."driver"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tacho_file_sha256" ON "tacho_file" USING btree ("org_id","sha256");--> statement-breakpoint
CREATE INDEX "tacho_file_received" ON "tacho_file" USING btree ("org_id","received_at");--> statement-breakpoint
CREATE INDEX "tacho_file_vehicle" ON "tacho_file" USING btree ("vehicle_id","last_day");--> statement-breakpoint
CREATE INDEX "tacho_file_driver" ON "tacho_file" USING btree ("driver_id","last_day");--> statement-breakpoint
ALTER TABLE "tacho_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_file" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_file" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_file" FOR ALL TO fs_system USING (true) WITH CHECK (true);
