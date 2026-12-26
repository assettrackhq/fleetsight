ALTER TABLE "sensor_change" ADD COLUMN "reported" boolean DEFAULT true NOT NULL;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
-- A keyed report that omitted the key proves a restoration. Missing and legacy reports stay
-- genuine: retention may already have removed the only evidence, and sensor-change supersession
-- is safer than reviving an old captured value on an unprovable guess.
UPDATE sensor_change s SET reported = false
FROM telemetry t
LEFT JOIN param_keys p ON p.org_id = t.org_id AND p.ident = t.ident AND p.id = t.keys_id
WHERE t.org_id = s.org_id AND t.ident = s.ident AND t.at = s.at
  AND t.keys_id IS NOT NULL AND NOT (s.key = ANY(p.keys));--> statement-breakpoint
RESET ROLE;