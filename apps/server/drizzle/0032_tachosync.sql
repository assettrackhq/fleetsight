CREATE TABLE "tacho_sync" (
	"org_id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"company_name" text NOT NULL,
	"api_key" text NOT NULL,
	"checkpoint" timestamp (3) with time zone,
	"last_run_at" timestamp (3) with time zone,
	"last_error" text,
	"linked_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tacho_sync_seen" (
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"remote_id" text NOT NULL,
	"file_id" text,
	"seen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tacho_sync_seen_org_id_kind_remote_id_pk" PRIMARY KEY("org_id","kind","remote_id")
);
--> statement-breakpoint
ALTER TABLE "tacho_sync" ADD CONSTRAINT "tacho_sync_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_sync_seen" ADD CONSTRAINT "tacho_sync_seen_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_sync_seen" ADD CONSTRAINT "tacho_sync_seen_file_id_tacho_file_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."tacho_file"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tacho_sync" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_sync" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_sync" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_sync" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "tacho_sync_seen" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tacho_sync_seen" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "tacho_sync_seen" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "tacho_sync_seen" FOR ALL TO fs_system USING (true) WITH CHECK (true);
