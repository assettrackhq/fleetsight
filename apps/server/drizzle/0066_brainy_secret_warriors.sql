CREATE TABLE "driver_group" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "driver_group_member" (
	"org_id" text NOT NULL,
	"group_id" text NOT NULL,
	"driver_id" text NOT NULL,
	CONSTRAINT "driver_group_member_group_id_driver_id_pk" PRIMARY KEY("group_id","driver_id")
);
--> statement-breakpoint
ALTER TABLE "driver_group" ADD CONSTRAINT "driver_group_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_group_member" ADD CONSTRAINT "driver_group_member_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_group_member" ADD CONSTRAINT "driver_group_member_group_id_driver_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."driver_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_group_member" ADD CONSTRAINT "driver_group_member_driver_id_driver_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."driver"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_group_live_name" ON "driver_group" USING btree ("org_id",lower("name")) WHERE "driver_group"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "driver_group_org" ON "driver_group" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "driver_group_member_driver" ON "driver_group_member" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "driver_group_member_org" ON "driver_group_member" USING btree ("org_id");--> statement-breakpoint
-- Current groups are organisation-scoped everywhere, including migrations and cross-organisation jobs.
ALTER TABLE "driver_group" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "driver_group" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "driver_group" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "driver_group" FOR ALL TO fs_system USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "driver_group_member" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "driver_group_member" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "driver_group_member" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "driver_group_member" FOR ALL TO fs_system USING (true) WITH CHECK (true);