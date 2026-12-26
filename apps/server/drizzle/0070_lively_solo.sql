CREATE TABLE "pending_file_drop" (
	"org_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"asked_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_file_drop_org_id_storage_key_pk" PRIMARY KEY("org_id","storage_key")
);
--> statement-breakpoint
ALTER TABLE "pending_file_drop" ADD CONSTRAINT "pending_file_drop_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pending_file_drop_org" ON "pending_file_drop" USING btree ("org_id");--> statement-breakpoint
-- File deletion is a per-organisation durable job, including after a process restart.
ALTER TABLE "pending_file_drop" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pending_file_drop" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "pending_file_drop" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "pending_file_drop" FOR ALL TO fs_system USING (true) WITH CHECK (true);