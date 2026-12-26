CREATE TABLE "report_schedule" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"report_id" text NOT NULL,
	"cadence" text NOT NULL,
	"at_time" text NOT NULL,
	"day_of_week" integer,
	"day_of_month" integer,
	"zone" text NOT NULL,
	"zone_source" text DEFAULT 'organization' NOT NULL,
	"recipient_ids" jsonb,
	"enabled" boolean DEFAULT false NOT NULL,
	"next_run_at" timestamp (3) with time zone,
	"next_wall" text,
	"next_dst" text,
	"last_run_at" timestamp (3) with time zone,
	"last_status" text,
	"last_error" text,
	"last_run_id" text,
	"principal_id" text NOT NULL,
	"principal_name" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"updated_by" text NOT NULL,
	"updated_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_schedule_run" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"schedule_id" text NOT NULL,
	"report_id" text NOT NULL,
	"cadence" text NOT NULL,
	"zone" text NOT NULL,
	"boundary_key" text NOT NULL,
	"wall" text NOT NULL,
	"scheduled_at" timestamp (3) with time zone,
	"dst" text NOT NULL,
	"period_from" text NOT NULL,
	"period_to" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"prepared_by" text DEFAULT '' NOT NULL,
	"recipients" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"processing_at" timestamp (3) with time zone,
	"processing_token" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_schedule" ADD CONSTRAINT "report_schedule_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_schedule" ADD CONSTRAINT "report_schedule_report_fk" FOREIGN KEY ("org_id","report_id") REFERENCES "public"."saved_report"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_schedule_run" ADD CONSTRAINT "report_schedule_run_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_schedule_run" ADD CONSTRAINT "report_schedule_run_schedule_id_report_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."report_schedule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "report_schedule_report" ON "report_schedule" USING btree ("org_id","report_id");--> statement-breakpoint
CREATE INDEX "report_schedule_due" ON "report_schedule" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE INDEX "report_schedule_org" ON "report_schedule" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "report_schedule_run_boundary" ON "report_schedule_run" USING btree ("org_id","schedule_id","boundary_key");--> statement-breakpoint
CREATE INDEX "report_schedule_run_history" ON "report_schedule_run" USING btree ("schedule_id","created_at","id");--> statement-breakpoint
CREATE INDEX "report_schedule_run_org" ON "report_schedule_run" USING btree ("org_id");
--> statement-breakpoint
-- A report schedule and its boundary history are per-organisation records, including retries and raw mail outcomes.
ALTER TABLE "report_schedule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_schedule" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "report_schedule" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "report_schedule" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "report_schedule_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_schedule_run" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "report_schedule_run" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "report_schedule_run" FOR ALL TO fs_system USING (true) WITH CHECK (true);
