CREATE TABLE "unit_command" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"name" text NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"asked_by" text,
	"asked_by_name" text,
	"reply" text,
	"error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"sent_at" timestamp (3) with time zone,
	"answered_at" timestamp (3) with time zone,
	"rtt_ms" integer
);
--> statement-breakpoint
ALTER TABLE "unit_command" ADD CONSTRAINT "unit_command_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_command" ADD CONSTRAINT "unit_command_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_command" ADD CONSTRAINT "unit_command_asked_by_user_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unit_command_queue" ON "unit_command" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "unit_command_vehicle" ON "unit_command" USING btree ("vehicle_id","created_at");--> statement-breakpoint
CREATE INDEX "unit_command_org" ON "unit_command" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "unit_command" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "unit_command" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "unit_command" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "unit_command" FOR ALL TO fs_system USING (true) WITH CHECK (true);
