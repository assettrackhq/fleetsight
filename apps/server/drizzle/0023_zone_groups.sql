CREATE TABLE "zone_group" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zone_group_zone" (
	"org_id" text NOT NULL,
	"group_id" text NOT NULL,
	"zone_id" text NOT NULL,
	CONSTRAINT "zone_group_zone_group_id_zone_id_pk" PRIMARY KEY("group_id","zone_id")
);
--> statement-breakpoint
ALTER TABLE "zone_group" ADD CONSTRAINT "zone_group_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zone_group_zone" ADD CONSTRAINT "zone_group_zone_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zone_group_zone" ADD CONSTRAINT "zone_group_zone_group_id_zone_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."zone_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zone_group_zone" ADD CONSTRAINT "zone_group_zone_zone_id_zone_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zone"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "zone_group_name" ON "zone_group" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE INDEX "zone_group_org" ON "zone_group" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "zone_group_zone_zone" ON "zone_group_zone" USING btree ("zone_id");--> statement-breakpoint
CREATE INDEX "zone_group_zone_org" ON "zone_group_zone" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "zone_group" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zone_group" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "zone_group" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "zone_group" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "zone_group_zone" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zone_group_zone" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "zone_group_zone" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "zone_group_zone" FOR ALL TO fs_system USING (true) WITH CHECK (true);
