CREATE TABLE "zone" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"geometry" jsonb,
	"center_lat" double precision NOT NULL,
	"center_lon" double precision NOT NULL,
	"radius_m" double precision,
	"colour" text NOT NULL,
	"description" text,
	"groups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "zone" ADD CONSTRAINT "zone_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "zone_org" ON "zone" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "zone" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zone" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "zone" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "zone" FOR ALL TO fs_system USING (true) WITH CHECK (true);
