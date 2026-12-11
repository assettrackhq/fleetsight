CREATE TABLE "device_login" (
	"org_id" text,
	"id" text PRIMARY KEY NOT NULL,
	"device_hash" text NOT NULL,
	"user_code" text NOT NULL,
	"client" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"approver_id" text,
	"approver_name" text,
	"key_name" text,
	"role" text,
	"actions" jsonb,
	"key_expires_at" timestamp (3) with time zone,
	"key_id" text,
	CONSTRAINT "device_login_device_hash_unique" UNIQUE("device_hash"),
	CONSTRAINT "device_login_user_code_unique" UNIQUE("user_code")
);
--> statement-breakpoint
ALTER TABLE "device_login" ADD CONSTRAINT "device_login_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_login_expiry" ON "device_login" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "device_login_org" ON "device_login" USING btree ("org_id");--> statement-breakpoint
-- A waiting row has no organisation yet, so fs_app sees none of them: every lookup of one runs as
-- fs_system through acrossOrgs, and approval writes the approver's organisation into it.
ALTER TABLE "device_login" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_login" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "device_login" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "device_login" FOR ALL TO fs_system USING (true) WITH CHECK (true);
