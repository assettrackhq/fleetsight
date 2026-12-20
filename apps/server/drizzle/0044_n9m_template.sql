-- Every organisation also holds the Streamax N9M template. Each formula reads a standard parameter
-- name the N9M decoder sends as it came; the decoder sends no mileage, so the template has none.
-- The organisation trigger runs this function when a new organisation is inserted.
CREATE OR REPLACE FUNCTION app.seed_sensor_templates(org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor_template (org_id, id, name) VALUES
    (org, 'eh26', 'JT/T 808 EH26'),
    (org, 'fmb920', 'Teltonika FMB920'),
    (org, 'fmb130', 'Teltonika FMB130'),
    (org, 'fmc130', 'Teltonika FMC130'),
    (org, 'n9m', 'Streamax N9M')
  ON CONFLICT (org_id, id) DO NOTHING;
  INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital)
  SELECT org, t.template, e.id, e.position, e.name, e.type, e.formulas, e.unit, e.icon, e.digital
  FROM (VALUES ('eh26', 'jt808'), ('fmb920', 'fmb'), ('fmb130', 'fmb130'), ('fmc130', 'fmb130'), ('n9m', 'n9m')) t(template, kind)
  JOIN (VALUES
    ('jt808', 'ignition', 0, 'Ignition', 'ignition', ARRAY['bit(jt808.status, 1)'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('jt808', 'mileage', 1, 'Mileage', 'mileage', ARRAY['jt808.0x01 / 10'], 'km', 'milestone', NULL),
    ('jt808', 'storage', 2, 'Storage', 'storage', ARRAY['jt808.0x17 != 0'], '', 'hardDrive',
      '{"on":{"word":"Fault","tone":"red"},"off":{"word":"OK","tone":"neutral"}}'::jsonb),
    ('jt808', 'signal', 3, 'Signal', 'custom', ARRAY['jt808.0x30'], '', 'signal', NULL),
    ('fmb', 'ignition', 0, 'Ignition', 'ignition', ARRAY['teltonika.239 != 0'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('fmb', 'mileage', 1, 'Mileage', 'mileage', ARRAY['teltonika.16 * 0.001'], 'km', 'milestone', NULL),
    ('fmb', 'power', 2, 'Power', 'custom', ARRAY['teltonika.66 * 0.001'], 'V', 'plug', NULL),
    ('fmb', 'battery', 3, 'Battery', 'custom', ARRAY['teltonika.67 * 0.001'], 'V', 'battery', NULL),
    ('fmb', 'signal', 4, 'Signal', 'custom', ARRAY['teltonika.21'], '', 'signal', NULL),
    ('fmb130', 'input1', 5, 'Input 1', 'customDigital', ARRAY['teltonika.1'], '', 'power',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('fmb130', 'temperature', 6, 'Temperature', 'custom', ARRAY['signed(teltonika.72, 32) * 0.1'], '°C', 'thermometer', NULL),
    ('n9m', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'signal', 1, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL),
    ('n9m', 'power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage / 100'], 'V', 'plug', NULL)
  ) e(kind, id, position, name, type, formulas, unit, icon, digital)
    ON e.kind = t.kind OR (t.kind = 'fmb130' AND e.kind = 'fmb')
  ON CONFLICT (org_id, template_id, id) DO NOTHING
$$;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
INSERT INTO sensor_template (org_id, id, name)
SELECT id, 'n9m', 'Streamax N9M' FROM organization
ON CONFLICT (org_id, id) DO NOTHING;--> statement-breakpoint
INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital)
SELECT o.id, 'n9m', e.id, e.position, e.name, e.type, e.formulas, e.unit, e.icon, e.digital
FROM organization o
CROSS JOIN (VALUES
  ('ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
    '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
  ('signal', 1, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL::jsonb),
  ('power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage / 100'], 'V', 'plug', NULL::jsonb)
) e(id, position, name, type, formulas, unit, icon, digital)
ON CONFLICT (org_id, template_id, id) DO NOTHING;--> statement-breakpoint
RESET ROLE;
