-- Seeds every organisation with the JT/T 808 EH26 and the Teltonika FMB920, FMB130 and FMC130
-- templates; the organisation trigger runs this function when a new organisation is inserted.
CREATE OR REPLACE FUNCTION app.seed_sensor_templates(org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor_template (org_id, id, name) VALUES
    (org, 'eh26', 'JT/T 808 EH26'),
    (org, 'fmb920', 'Teltonika FMB920'),
    (org, 'fmb130', 'Teltonika FMB130'),
    (org, 'fmc130', 'Teltonika FMC130')
  ON CONFLICT (org_id, id) DO NOTHING;
  INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital) VALUES
    (org, 'eh26', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'eh26', 'mileage', 1, 'Mileage', 'mileage', ARRAY['vehicle.mileage'], 'km', 'milestone', NULL),
    (org, 'eh26', 'storage', 2, 'Storage', 'storage', ARRAY['storage.fault.bitmask != 0'], '', 'hardDrive',
      '{"on":{"word":"Fault","tone":"red"},"off":{"word":"OK","tone":"neutral"}}'::jsonb),
    (org, 'eh26', 'signal', 3, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL),
    (org, 'fmb920', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'fmb920', 'mileage', 1, 'Mileage', 'mileage', ARRAY['vehicle.mileage'], 'km', 'milestone', NULL),
    (org, 'fmb920', 'power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage'], 'V', 'plug', NULL),
    (org, 'fmb920', 'battery', 3, 'Battery', 'custom', ARRAY['battery.voltage'], 'V', 'battery', NULL),
    (org, 'fmb920', 'signal', 4, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL),
    (org, 'fmb130', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'fmb130', 'mileage', 1, 'Mileage', 'mileage', ARRAY['vehicle.mileage'], 'km', 'milestone', NULL),
    (org, 'fmb130', 'power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage'], 'V', 'plug', NULL),
    (org, 'fmb130', 'battery', 3, 'Battery', 'custom', ARRAY['battery.voltage'], 'V', 'battery', NULL),
    (org, 'fmb130', 'signal', 4, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL),
    (org, 'fmb130', 'input1', 5, 'Input 1', 'customDigital', ARRAY['din.1'], '', 'power',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'fmb130', 'temperature', 6, 'Temperature', 'custom', ARRAY['sensor.temperature.1'], '°C', 'thermometer', NULL),
    (org, 'fmc130', 'ignition', 0, 'Ignition', 'ignition', ARRAY['engine.ignition.status'], '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'fmc130', 'mileage', 1, 'Mileage', 'mileage', ARRAY['vehicle.mileage'], 'km', 'milestone', NULL),
    (org, 'fmc130', 'power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage'], 'V', 'plug', NULL),
    (org, 'fmc130', 'battery', 3, 'Battery', 'custom', ARRAY['battery.voltage'], 'V', 'battery', NULL),
    (org, 'fmc130', 'signal', 4, 'Signal', 'custom', ARRAY['gsm.signal.level'], '', 'signal', NULL),
    (org, 'fmc130', 'input1', 5, 'Input 1', 'customDigital', ARRAY['din.1'], '', 'power',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    (org, 'fmc130', 'temperature', 6, 'Temperature', 'custom', ARRAY['sensor.temperature.1'], '°C', 'thermometer', NULL)
  ON CONFLICT (org_id, template_id, id) DO NOTHING
$$;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
SELECT app.seed_sensor_templates(id) FROM organization;--> statement-breakpoint
RESET ROLE;
