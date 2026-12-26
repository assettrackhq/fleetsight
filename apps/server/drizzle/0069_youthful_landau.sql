SET LOCAL ROLE fs_system;--> statement-breakpoint
-- Preserve every surviving keyed report at its own time, not merely the latest one. Historical
-- reads need the reports within their bound even after the corresponding telemetry expires.
-- Restorations stay unreported; an equal later real report is nevertheless durable evidence.
-- Each report is matched only to the change in force at that moment: pairing every change with
-- every later report took minutes on one busy unit, with the server down.
INSERT INTO sensor_change (org_id, ident, key, at, value, reported)
SELECT original.org_id, original.ident, original.key, report.at, original.value, true
FROM (
  SELECT org_id, ident, key, at, value,
    COALESCE(lead(at) OVER (PARTITION BY org_id, ident, key ORDER BY at), 'infinity') AS until
  FROM sensor_change
) original
JOIN telemetry report ON report.org_id = original.org_id AND report.ident = original.ident
  AND report.at > original.at AND report.at < original.until
LEFT JOIN param_keys p ON p.org_id = report.org_id AND p.ident = report.ident AND p.id = report.keys_id
WHERE report.keys_id IS NULL OR original.key = ANY(p.keys)
ON CONFLICT DO NOTHING;--> statement-breakpoint
RESET ROLE;
