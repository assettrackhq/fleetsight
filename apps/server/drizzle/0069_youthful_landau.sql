ALTER TABLE "sensor_change" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
-- A surviving keyed report that follows this change without another change proves the same value
-- was reported again, even after the report reaches retention. Missing and legacy key sets keep
-- report semantics as in 0068. A restoration is never the origin of a confirmation.
UPDATE sensor_change s SET confirmed_at = c.confirmed_at
FROM (
  SELECT original.org_id, original.ident, original.key, original.at, MAX(report.at) AS confirmed_at
  FROM sensor_change original
  JOIN telemetry report ON report.org_id = original.org_id AND report.ident = original.ident
    AND report.at > original.at
  LEFT JOIN param_keys p ON p.org_id = report.org_id AND p.ident = report.ident AND p.id = report.keys_id
  WHERE original.reported AND (report.keys_id IS NULL OR original.key = ANY(p.keys))
    AND NOT EXISTS (
      SELECT FROM sensor_change intervening
      WHERE intervening.org_id = original.org_id AND intervening.ident = original.ident
        AND intervening.key = original.key AND intervening.at > original.at
        AND intervening.at <= report.at
    )
  GROUP BY original.org_id, original.ident, original.key, original.at
) c
WHERE s.org_id = c.org_id AND s.ident = c.ident AND s.key = c.key AND s.at = c.at;--> statement-breakpoint
RESET ROLE;
