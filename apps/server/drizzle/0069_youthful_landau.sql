SET LOCAL ROLE fs_system;--> statement-breakpoint
-- Preserve every surviving keyed report at its own time, not merely the latest one. Historical
-- reads need the reports within their bound even after the corresponding telemetry expires.
-- Restorations stay unreported; an equal later real report is nevertheless durable evidence.
INSERT INTO sensor_change (org_id, ident, key, at, value, reported)
SELECT original.org_id, original.ident, original.key, report.at, original.value, true
FROM sensor_change original
JOIN telemetry report ON report.org_id = original.org_id AND report.ident = original.ident
  AND report.at > original.at
LEFT JOIN param_keys p ON p.org_id = report.org_id AND p.ident = report.ident AND p.id = report.keys_id
WHERE (report.keys_id IS NULL OR original.key = ANY(p.keys))
  AND NOT EXISTS (
    SELECT FROM sensor_change intervening
    WHERE intervening.org_id = original.org_id AND intervening.ident = original.ident
      AND intervening.key = original.key AND intervening.at > original.at
      AND intervening.at <= report.at
  )
ON CONFLICT DO NOTHING;--> statement-breakpoint
RESET ROLE;
