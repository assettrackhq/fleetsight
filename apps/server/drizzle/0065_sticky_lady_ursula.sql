CREATE TABLE "time_alert" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"wall_time" text NOT NULL,
	"days" jsonb NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"recipient_ids" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_occurrence" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"alert_id" text NOT NULL,
	"alert_name" text NOT NULL,
	"wall" text NOT NULL,
	"zone" text NOT NULL,
	"scheduled_at" timestamp (3) with time zone,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"recipients" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" text DEFAULT 'Waiting for the scheduled wall time.' NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"processing_at" timestamp (3) with time zone,
	"processing_token" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "time_alert" ADD CONSTRAINT "time_alert_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_occurrence" ADD CONSTRAINT "time_occurrence_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_occurrence" ADD CONSTRAINT "time_occurrence_alert_id_time_alert_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."time_alert"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "time_alert_org" ON "time_alert" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "time_alert_name" ON "time_alert" USING btree ("org_id","name");--> statement-breakpoint
CREATE INDEX "time_occurrence_org" ON "time_occurrence" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "time_occurrence_boundary" ON "time_occurrence" USING btree ("alert_id","wall");--> statement-breakpoint
CREATE INDEX "time_occurrence_due" ON "time_occurrence" USING btree ("org_id","processing_at","scheduled_at");--> statement-breakpoint
CREATE INDEX "time_occurrence_history" ON "time_occurrence" USING btree ("alert_id","created_at","id");
--> statement-breakpoint
-- The clock's literal letters and named recipients are organisation data at rest and in every retry.
ALTER TABLE "time_alert" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "time_alert" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "time_alert" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "time_alert" FOR ALL TO fs_system USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "time_occurrence" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "time_occurrence" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON "time_occurrence" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON "time_occurrence" FOR ALL TO fs_system USING (true) WITH CHECK (true);