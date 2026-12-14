CREATE TABLE "param_keys" (
	"org_id" text NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "param_keys_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ident" text NOT NULL,
	"digest" text NOT NULL,
	"keys" text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sensor" (
	"org_id" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"id" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"formula" text NOT NULL,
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
	CONSTRAINT "sensor_vehicle_id_id_pk" PRIMARY KEY("vehicle_id","id")
);
--> statement-breakpoint
ALTER TABLE "telemetry" ADD COLUMN "keys_id" integer;--> statement-breakpoint
ALTER TABLE "param_keys" ADD CONSTRAINT "param_keys_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor" ADD CONSTRAINT "sensor_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor" ADD CONSTRAINT "sensor_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "param_keys_once" ON "param_keys" USING btree ("org_id","ident","digest");--> statement-breakpoint
CREATE UNIQUE INDEX "sensor_name" ON "sensor" USING btree ("vehicle_id",lower("name"));--> statement-breakpoint
CREATE INDEX "sensor_org" ON "sensor" USING btree ("org_id");
--> statement-breakpoint
ALTER TABLE "sensor" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensor" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "sensor" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "sensor" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "param_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "param_keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "param_keys" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "param_keys" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
-- The seven sensors that read what the fixed list read before units had sensors of their own.
CREATE FUNCTION app.seed_sensors(org text, unit text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital) VALUES
    (org, unit, 'speed', 0, 'Speed', 'system', 'position.speed', 'km/h', 'gauge', NULL),
    (org, unit, 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, unit, 'satellites', 2, 'Satellites', 'system', 'position.satellites', '', 'signal', NULL),
    (org, unit, 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    (org, unit, 'altitude', 4, 'Altitude', 'system', 'position.altitude', 'm', 'dot', NULL),
    (org, unit, 'heading', 5, 'Heading', 'system', 'position.direction', '°', 'dot', NULL),
    (org, unit, 'odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)
  ON CONFLICT DO NOTHING
$$;--> statement-breakpoint
CREATE FUNCTION app.vehicle_sensors() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM app.seed_sensors(NEW.org_id, NEW.id); RETURN NEW; END $$;--> statement-breakpoint
CREATE TRIGGER vehicle_sensors AFTER INSERT ON vehicle FOR EACH ROW EXECUTE FUNCTION app.vehicle_sensors();--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
SELECT app.seed_sensors(org_id, id) FROM vehicle;--> statement-breakpoint
RESET ROLE;
