CREATE TABLE "tacho_lock" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"lock_in" timestamp (3) with time zone,
	"lock_out" timestamp (3) with time zone,
	"company_name" text NOT NULL,
	"company_card" text,
	CONSTRAINT "tacho_lock_once" UNIQUE NULLS NOT DISTINCT("org_id","vehicle_id","lock_in","company_card")
);
--> statement-breakpoint
CREATE TABLE "tacho_reminder" (
	"org_id" text NOT NULL,
	"subject" text NOT NULL,
	"subject_id" text NOT NULL,
	"due_on" date NOT NULL,
	"sent_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tacho_reminder_org_id_subject_subject_id_due_on_pk" PRIMARY KEY("org_id","subject","subject_id","due_on")
);
--> statement-breakpoint
CREATE TABLE "tacho_unit" (
	"org_id" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"tracked_from" date NOT NULL,
	CONSTRAINT "tacho_unit_org_id_vehicle_id_pk" PRIMARY KEY("org_id","vehicle_id")
);
--> statement-breakpoint
ALTER TABLE "tacho_file" ADD COLUMN "card_expires_on" date;--> statement-breakpoint
ALTER TABLE "tacho_file" ADD COLUMN "downloaded_by" text;--> statement-breakpoint
ALTER TABLE "tacho_lock" ADD CONSTRAINT "tacho_lock_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_lock" ADD CONSTRAINT "tacho_lock_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_reminder" ADD CONSTRAINT "tacho_reminder_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_unit" ADD CONSTRAINT "tacho_unit_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_unit" ADD CONSTRAINT "tacho_unit_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_unit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_unit" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_unit" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_unit" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "tacho_lock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_lock" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_lock" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_lock" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "tacho_reminder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_reminder" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_reminder" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_reminder" FOR ALL TO fs_system USING (true) WITH CHECK (true);
