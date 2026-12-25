-- The N9M defaults gain the alarm states and card health over the standard names its decoder
-- sends. The seeded template carries the same entries, and existing units still on a seeded set get
-- them once.
CREATE OR REPLACE FUNCTION app.default_sensors(protocol text) RETURNS TABLE (id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
LANGUAGE sql IMMUTABLE AS $$
  SELECT d.id, d.position, d.name, d.type, d.formula, d.unit, d.icon, d.digital FROM (VALUES
    (NULL, 'speed', 0, 'Speed', 'system', 'position.speed', 'km/h', 'gauge', NULL::jsonb),
    (NULL, 'satellites', 2, 'Satellites', 'system', 'position.satellites', '', 'signal', NULL),
    (NULL, 'altitude', 4, 'Altitude', 'system', 'position.altitude', 'm', 'dot', NULL),
    (NULL, 'heading', 5, 'Heading', 'system', 'position.direction', '°', 'dot', NULL),
    ('teltonika', 'ignition', 1, 'Ignition', 'ignition', 'teltonika.239 != 0', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('teltonika', 'signal', 3, 'Signal', 'custom', 'teltonika.21', '', 'signal', NULL),
    ('teltonika', 'odometer', 6, 'Odometer', 'mileage', 'teltonika.16 * 0.001', 'km', 'milestone', NULL),
    ('teltonika', 'power', 7, 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug', NULL),
    ('teltonika', 'trip', 8, 'Trip', 'customDigital', 'teltonika.250 != 0', '', 'timer',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('jt808', 'ignition', 1, 'Ignition', 'ignition', 'bit(jt808.status, 1)', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('jt808', 'signal', 3, 'Signal', 'custom', 'jt808.0xe8_0x2003_4 ?? jt808.0x30', '', 'signal', NULL),
    ('jt808', 'odometer', 6, 'Odometer', 'mileage', 'jt808.0x01 / 10', 'km', 'milestone', NULL),
    ('howen', 'ignition', 1, 'Ignition', 'ignition', 'howen.basic.acc', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('howen', 'signal', 3, 'Signal', 'custom', 'howen.network.signal', '', 'signal', NULL),
    ('howen', 'odometer', 6, 'Odometer', 'mileage', 'howen.statistics.total / 1000', 'km', 'milestone', NULL),
    ('n9m', 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('n9m', 'power', 7, 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug', NULL),
    ('n9m', 'gnssFailure', 8, 'GPS failure', 'customDigital', 'gnss.failure.alarm', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'shutdown', 9, 'Power off', 'customDigital', 'if(shutdown.alarm, 1, shutdown.alarm)', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'videoLoss', 10, 'Video loss', 'customDigital', 'video.loss.alarm', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'videoBlind', 11, 'Camera covered', 'customDigital', 'video.blind.alarm', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'lowVoltage', 12, 'Low voltage', 'customDigital', 'low.voltage.alarm', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'emergency', 13, 'Emergency', 'customDigital', 'emergency.alarm', '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'storage', 14, 'Storage', 'storage', 'storage.media.malfunction', '', 'hardDrive',
      '{"on":{"word":"Fault","tone":"red"},"off":{"word":"OK","tone":"neutral"}}'::jsonb),
    ('n9m', 'card1Free', 15, 'Card 1 free space', 'custom', 'storage.media.free.size.1 / storage.media.total.size.1 * 100', '%', 'hardDrive', NULL),
    ('n9m', 'card2Free', 16, 'Card 2 free space', 'custom', 'storage.media.free.size.2 / storage.media.total.size.2 * 100', '%', 'hardDrive', NULL)
  ) AS d(protocol, id, position, name, type, formula, unit, icon, digital)
  WHERE d.protocol IS NULL OR d.protocol = $1
$$;--> statement-breakpoint
-- Every set a unit is seeded with, by kind: the GPS one, each protocol's, the old N9M set, and
-- `named`, the seven seeded before parameters were raw. Old N9M units still count as seeded.
CREATE OR REPLACE FUNCTION app.seeded_sensors() RETURNS TABLE (kind text, id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p, 'gps'), d.* FROM unnest(ARRAY[NULL, 'teltonika', 'jt808', 'howen', 'n9m']) p, app.default_sensors(p) d
  UNION ALL SELECT 'n9m-old', d.* FROM app.default_sensors(NULL) d
  UNION ALL SELECT 'named', d.* FROM app.default_sensors(NULL) d
  UNION ALL VALUES
    ('n9m-old', 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m-old', 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('n9m-old', 'power', 7, 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug', NULL),
    ('named', 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('named', 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('named', 'odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)
$$;--> statement-breakpoint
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
    ('n9m', 'power', 2, 'Power', 'custom', ARRAY['external.powersource.voltage / 100'], 'V', 'plug', NULL),
    ('n9m', 'gnssFailure', 3, 'GPS failure', 'customDigital', ARRAY['gnss.failure.alarm'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'shutdown', 4, 'Power off', 'customDigital', ARRAY['if(shutdown.alarm, 1, shutdown.alarm)'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'videoLoss', 5, 'Video loss', 'customDigital', ARRAY['video.loss.alarm'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'videoBlind', 6, 'Camera covered', 'customDigital', ARRAY['video.blind.alarm'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'lowVoltage', 7, 'Low voltage', 'customDigital', ARRAY['low.voltage.alarm'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'emergency', 8, 'Emergency', 'customDigital', ARRAY['emergency.alarm'], '', 'power',
      '{"on":{"word":"Active","tone":"red"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('n9m', 'storage', 9, 'Storage', 'storage', ARRAY['storage.media.malfunction'], '', 'hardDrive',
      '{"on":{"word":"Fault","tone":"red"},"off":{"word":"OK","tone":"neutral"}}'::jsonb),
    ('n9m', 'card1Free', 10, 'Card 1 free space', 'custom',
      ARRAY['storage.media.free.size.1 / storage.media.total.size.1 * 100'], '%', 'hardDrive', NULL),
    ('n9m', 'card2Free', 11, 'Card 2 free space', 'custom',
      ARRAY['storage.media.free.size.2 / storage.media.total.size.2 * 100'], '%', 'hardDrive', NULL)
  ) e(kind, id, position, name, type, formulas, unit, icon, digital)
    ON e.kind = t.kind OR (t.kind = 'fmb130' AND e.kind = 'fmb')
  ON CONFLICT (org_id, template_id, id) DO NOTHING
$$;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
-- The new rows are the n9m defaults that the old seeded set does not hold; the old template is
-- the old non-system rows in the template's own order.
CREATE TEMP TABLE n9m_new ON COMMIT DROP AS
SELECT d.* FROM app.default_sensors('n9m') d
EXCEPT
SELECT o.id, o.position, o.name, o.type, o.formula, o.unit, o.icon, o.digital
FROM app.seeded_sensors() o
WHERE o.kind = 'n9m-old';--> statement-breakpoint
CREATE TEMP TABLE n9m_old_template ON COMMIT DROP AS
SELECT o.id, (row_number() OVER (ORDER BY o.position) - 1)::integer AS position,
  o.name, o.type, ARRAY[o.formula] AS formulas, o.unit, o.icon, o.digital
FROM app.seeded_sensors() o
WHERE o.kind = 'n9m-old' AND o.type <> 'system';--> statement-breakpoint
INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital)
SELECT t.org_id, t.id, e.id, e.position, e.name, e.type, ARRAY[e.formula], e.unit, e.icon, e.digital
FROM sensor_template t
CROSS JOIN n9m_new e
WHERE t.id = 'n9m'
  AND t.name = 'Streamax N9M'
  AND (SELECT count(*) FROM sensor_template_entry x WHERE x.org_id = t.org_id AND x.template_id = t.id) = 3
  AND NOT EXISTS (
    SELECT 1 FROM sensor_template_entry x
    WHERE x.org_id = t.org_id AND x.template_id = t.id
      AND NOT EXISTS (
        SELECT 1 FROM n9m_old_template o
        WHERE o.id = x.id AND o.position = x.position AND o.name = x.name AND o.type = x.type
          AND o.formulas = x.formulas AND o.unit = x.unit AND o.icon = x.icon
          AND o.digital IS NOT DISTINCT FROM x.digital
          AND x.calibration = '[]'::jsonb AND x.min IS NULL AND x.max IS NULL AND x.validator IS NULL
          AND x.intervals = '[]'::jsonb AND x.shown AND x.unavailable IS NULL AND x.channel IS NULL
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM vehicle v
    JOIN sensor s ON s.vehicle_id = v.id
    WHERE v.org_id = t.org_id AND v.sensor_template_id = t.id
      AND (lower(s.name) = lower(e.name)
        OR (e.type IN ('ignition', 'mileage', 'engineHours', 'storage') AND s.type = e.type))
  )
  AND NOT EXISTS (
    SELECT 1 FROM vehicle v
    WHERE v.org_id = t.org_id AND v.sensor_template_id = t.id
      AND (SELECT count(*) FROM sensor s WHERE s.vehicle_id = v.id)
        + (SELECT coalesce(sum(cardinality(te.formulas)), 0) FROM sensor_template_entry te
           WHERE te.org_id = t.org_id AND te.template_id = t.id
             AND NOT (te.id = ANY(v.sensor_detached)))
        + (SELECT count(*) FROM n9m_new) > 64
  )
ON CONFLICT (org_id, template_id, id) DO NOTHING;--> statement-breakpoint
WITH candidates AS (
  SELECT v.org_id, v.id AS vehicle_id, e.id, e.position, e.name, e.type, e.formula, e.unit, e.icon, e.digital,
    row_number() OVER (PARTITION BY v.id ORDER BY e.position) AS rn
  FROM vehicle v
  CROSS JOIN n9m_new e
  WHERE coalesce(v.protocol, v.expected_protocol) = 'n9m'
    AND NOT EXISTS (
      SELECT 1 FROM sensor s
      WHERE s.vehicle_id = v.id
        AND (lower(s.name) = lower(e.name)
          OR (e.type IN ('ignition', 'mileage', 'engineHours', 'storage') AND s.type = e.type))
    )
    AND NOT EXISTS (
      SELECT 1 FROM sensor_template_entry te
      WHERE te.org_id = v.org_id AND te.template_id = v.sensor_template_id
        AND (lower(te.name) = lower(e.name)
          OR (e.type IN ('ignition', 'mileage', 'engineHours', 'storage') AND te.type = e.type))
    )
), room AS (
  SELECT v.id AS vehicle_id,
    (SELECT count(*) FROM sensor s WHERE s.vehicle_id = v.id)
      + (SELECT coalesce(sum(cardinality(te.formulas)), 0) FROM sensor_template_entry te
         WHERE te.org_id = v.org_id AND te.template_id = v.sensor_template_id
           AND NOT (te.id = ANY(v.sensor_detached))) AS existing
  FROM vehicle v
  WHERE coalesce(v.protocol, v.expected_protocol) = 'n9m'
)
INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
SELECT c.org_id, c.vehicle_id, c.id, c.position, c.name, c.type, c.formula, c.unit, c.icon, c.digital
FROM candidates c
JOIN room r ON r.vehicle_id = c.vehicle_id
WHERE r.existing + c.rn <= 64
ON CONFLICT (vehicle_id, id) DO NOTHING;--> statement-breakpoint
RESET ROLE;
