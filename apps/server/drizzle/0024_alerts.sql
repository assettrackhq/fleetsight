CREATE TABLE "alert" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean NOT NULL,
	"level" text NOT NULL,
	"units" jsonb NOT NULL,
	"trigger" jsonb NOT NULL,
	"filters" jsonb NOT NULL,
	"timing" jsonb NOT NULL,
	"edges" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"active_from" timestamp (3) with time zone,
	"active_to" timestamp (3) with time zone,
	"created_by" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"trigger_edited_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_action" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"firing_id" text NOT NULL,
	"index" integer NOT NULL,
	"kind" text NOT NULL,
	"action" jsonb NOT NULL,
	"status" text NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp (3) with time zone,
	"result" jsonb,
	"error" text,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_firing" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"alert_id" text,
	"alert_name" text NOT NULL,
	"level" text NOT NULL,
	"vehicle_id" text,
	"unit_name" text NOT NULL,
	"key" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"edge" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_action" ADD CONSTRAINT "alert_action_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_action" ADD CONSTRAINT "alert_action_firing_id_alert_firing_id_fk" FOREIGN KEY ("firing_id") REFERENCES "public"."alert_firing"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_firing" ADD CONSTRAINT "alert_firing_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_firing" ADD CONSTRAINT "alert_firing_alert_id_alert_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."alert"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_firing" ADD CONSTRAINT "alert_firing_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_org" ON "alert" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "alert_action_org" ON "alert_action" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_action_firing_index" ON "alert_action" USING btree ("firing_id","index");--> statement-breakpoint
CREATE INDEX "alert_action_waiting" ON "alert_action" USING btree ("status","retry_at");--> statement-breakpoint
CREATE INDEX "alert_action_push" ON "alert_action" USING btree (("result" ->> 'alarmAt')) WHERE "alert_action"."kind" = 'push';--> statement-breakpoint
CREATE INDEX "alert_firing_org" ON "alert_firing" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_firing_key" ON "alert_firing" USING btree ("org_id","key");--> statement-breakpoint
CREATE INDEX "alert_firing_alert_at" ON "alert_firing" USING btree ("alert_id","at");--> statement-breakpoint
CREATE INDEX "alert_firing_at" ON "alert_firing" USING btree ("at");--> statement-breakpoint
ALTER TABLE "alert" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "alert" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "alert" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "alert_firing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_firing" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "alert_firing" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "alert_firing" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "alert_action" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_action" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "alert_action" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "alert_action" FOR ALL TO fs_system USING (true) WITH CHECK (true);
