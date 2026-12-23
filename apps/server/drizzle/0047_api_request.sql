CREATE TABLE "api_request" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"key_id" text NOT NULL,
	"owner_id" text,
	"owner_name" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"result" text NOT NULL,
	"code" text,
	"ms" integer NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_request" ADD CONSTRAINT "api_request_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_request_at" ON "api_request" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "api_request_key" ON "api_request" USING btree ("org_id","key_id","at");--> statement-breakpoint
ALTER TABLE "api_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_request" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "api_request" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "api_request" FOR ALL TO fs_system USING (true) WITH CHECK (true);
