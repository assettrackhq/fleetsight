CREATE TABLE "command_template" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"profile" text NOT NULL,
	"command" text NOT NULL,
	"protocol" text NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"owner_id" text,
	"owner_name" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "command_template_run" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL,
	"template_revision" integer NOT NULL,
	"template_name" text NOT NULL,
	"profile" text NOT NULL,
	"group_id" text,
	"unit_ids" jsonb NOT NULL,
	"actor_id" text,
	"actor_name" text DEFAULT '' NOT NULL,
	"command" text NOT NULL,
	"protocol" text NOT NULL,
	"properties" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "command_template_target" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"unit_name" text NOT NULL,
	"protocol" text,
	"compatible" boolean NOT NULL,
	"refusal" text,
	"command_id" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "command_template_target_refusal" CHECK (compatible or refusal is not null)
);
--> statement-breakpoint
ALTER TABLE "unit_command" ADD COLUMN "template_target_id" text;--> statement-breakpoint
ALTER TABLE "command_template" ADD CONSTRAINT "command_template_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template" ADD CONSTRAINT "command_template_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template" ADD CONSTRAINT "command_template_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template_run" ADD CONSTRAINT "command_template_run_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template_run" ADD CONSTRAINT "command_template_run_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template_target" ADD CONSTRAINT "command_template_target_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template_target" ADD CONSTRAINT "command_template_target_run_id_command_template_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."command_template_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_template_target" ADD CONSTRAINT "command_template_target_command_id_unit_command_id_fk" FOREIGN KEY ("command_id") REFERENCES "public"."unit_command"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "command_template_updated" ON "command_template" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "command_template_org" ON "command_template" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "command_template_run_template" ON "command_template_run" USING btree ("template_id","created_at");--> statement-breakpoint
CREATE INDEX "command_template_run_org" ON "command_template_run" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "command_template_target_run" ON "command_template_target" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "command_template_target_run_unit" ON "command_template_target" USING btree ("run_id","unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "command_template_target_command" ON "command_template_target" USING btree ("command_id");--> statement-breakpoint
CREATE INDEX "command_template_target_org" ON "command_template_target" USING btree ("org_id");--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['command_template', 'command_template_run', 'command_template_target']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY org ON %I USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())))',
      t
    );
    EXECUTE format(
      'CREATE POLICY system ON %I FOR ALL TO fs_system USING (true) WITH CHECK (true)', t
    );
  END LOOP;
END $$;