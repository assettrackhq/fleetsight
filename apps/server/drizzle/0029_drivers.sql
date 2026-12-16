CREATE TABLE "driver" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"employee_number" text,
	"status" text DEFAULT 'active' NOT NULL,
	"tracking_since" date,
	"erased_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "driver_assignment" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"driver_id" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"began_at" timestamp (3) with time zone NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"source" text NOT NULL,
	"created_by" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "driver_ident" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"driver_id" text NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"issuing_state" text DEFAULT '' NOT NULL,
	"expires_on" date,
	"valid_from" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "driver" ADD CONSTRAINT "driver_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_assignment" ADD CONSTRAINT "driver_assignment_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_assignment" ADD CONSTRAINT "driver_assignment_driver_id_driver_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."driver"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_assignment" ADD CONSTRAINT "driver_assignment_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_ident" ADD CONSTRAINT "driver_ident_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_ident" ADD CONSTRAINT "driver_ident_driver_id_driver_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."driver"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_org" ON "driver" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "driver_assignment_vehicle" ON "driver_assignment" USING btree ("vehicle_id","began_at");--> statement-breakpoint
CREATE INDEX "driver_assignment_driver" ON "driver_assignment" USING btree ("driver_id","began_at");--> statement-breakpoint
CREATE INDEX "driver_assignment_org" ON "driver_assignment" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_ident_current" ON "driver_ident" USING btree ("org_id","kind","issuing_state","value") WHERE "driver_ident"."valid_to" is null;--> statement-breakpoint
CREATE INDEX "driver_ident_driver" ON "driver_ident" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "driver_ident_org" ON "driver_ident" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "driver" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "driver" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "driver" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "driver" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "driver_ident" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "driver_ident" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "driver_ident" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "driver_ident" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "driver_assignment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "driver_assignment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "driver_assignment" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "driver_assignment" FOR ALL TO fs_system USING (true) WITH CHECK (true);
