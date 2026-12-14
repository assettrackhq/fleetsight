CREATE TABLE "sensor_template" (
	"org_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sensor_template_org_id_id_pk" PRIMARY KEY("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "sensor_template_entry" (
	"org_id" text NOT NULL,
	"template_id" text NOT NULL,
	"id" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"formulas" text[] NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"calibration" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"min" double precision,
	"max" double precision,
	"validator" jsonb,
	"icon" text NOT NULL,
	"digital" jsonb,
	"intervals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"shown" boolean DEFAULT true NOT NULL,
	"unavailable" double precision,
	"channel" integer,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sensor_template_entry_org_id_template_id_id_pk" PRIMARY KEY("org_id","template_id","id")
);
--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "sensor_template_id" text;--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "sensor_detached" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "sensor_template" ADD CONSTRAINT "sensor_template_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_template_entry" ADD CONSTRAINT "sensor_template_entry_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_template_entry" ADD CONSTRAINT "sensor_template_entry_template_fk" FOREIGN KEY ("org_id","template_id") REFERENCES "public"."sensor_template"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_template_entry" ADD CONSTRAINT "sensor_template_entry_formulas" CHECK (cardinality("sensor_template_entry"."formulas") >= 1);--> statement-breakpoint
CREATE UNIQUE INDEX "sensor_template_name" ON "sensor_template" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "sensor_template_entry_name" ON "sensor_template_entry" USING btree ("org_id","template_id",lower("name"));--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_sensor_template_fk" FOREIGN KEY ("org_id","sensor_template_id") REFERENCES "public"."sensor_template"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_template" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensor_template" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "sensor_template" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "sensor_template" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "sensor_template_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensor_template_entry" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "sensor_template_entry" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "sensor_template_entry" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
-- The seven sensors a unit starts with, now in one place: the seed inserts them and a template is
-- compiled with the system ones among them, so an entry may read $[Speed] as a unit's sensor may.
CREATE FUNCTION app.default_sensors() RETURNS TABLE (id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('speed', 0, 'Speed', 'system', 'position.speed', 'km/h', 'gauge', NULL::jsonb),
    ('ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('satellites', 2, 'Satellites', 'system', 'position.satellites', '', 'signal', NULL),
    ('signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('altitude', 4, 'Altitude', 'system', 'position.altitude', 'm', 'dot', NULL),
    ('heading', 5, 'Heading', 'system', 'position.direction', '°', 'dot', NULL),
    ('odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.seed_sensors(org text, unit text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
  -- Positional: a bare `unit` would name the column of app.default_sensors(), not the argument.
  SELECT $1, $2, d.id, d.position, d.name, d.type, d.formula, d.unit, d.icon, d.digital
  FROM app.default_sensors() d
  ON CONFLICT DO NOTHING
$$;--> statement-breakpoint
-- The JT/T 808 EH26 template every organisation has; no unit is put on it. Organisations are only
-- written as fs_system (0004), so the trigger's inserts pass that role's policy.
CREATE FUNCTION app.seed_sensor_templates(org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor_template (org_id, id, name) VALUES (org, 'eh26', 'JT/T 808 EH26')
  ON CONFLICT (org_id, id) DO NOTHING;
  INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital) VALUES
    (org, 'eh26', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'eh26', 'mileage', 1, 'Mileage', 'mileage', ARRAY['vehicle.mileage'], 'km', 'milestone', NULL),
    (org, 'eh26', 'storage', 2, 'Storage', 'storage', ARRAY['storage.fault.bitmask != 0'], '', 'hardDrive',
      '{"on":{"word":"Fault","tone":"red"},"off":{"word":"OK","tone":"neutral"}}'::jsonb),
    (org, 'eh26', 'signal', 3, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL)
  ON CONFLICT (org_id, template_id, id) DO NOTHING
$$;--> statement-breakpoint
CREATE FUNCTION app.organization_sensor_templates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM app.seed_sensor_templates(NEW.id); RETURN NEW; END $$;--> statement-breakpoint
CREATE TRIGGER organization_sensor_templates AFTER INSERT ON organization FOR EACH ROW EXECUTE FUNCTION app.organization_sensor_templates();--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
SELECT app.seed_sensor_templates(id) FROM organization;--> statement-breakpoint
RESET ROLE;
