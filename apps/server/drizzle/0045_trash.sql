CREATE TABLE "trash" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"record_id" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"rows" jsonb NOT NULL,
	"deleted_by" text,
	"deleted_by_name" text DEFAULT '' NOT NULL,
	"deleted_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"purge_after" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit" DROP CONSTRAINT "audit_org_id_organization_id_fk";
--> statement-breakpoint
ALTER TABLE "trash" ADD CONSTRAINT "trash_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trash_org" ON "trash" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "trash_purge" ON "trash" USING btree ("purge_after");--> statement-breakpoint
CREATE INDEX "trash_record" ON "trash" USING btree ("kind","record_id");
--> statement-breakpoint
ALTER TABLE "trash" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trash" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "trash" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "trash" FOR ALL TO fs_system USING (true) WITH CHECK (true);
