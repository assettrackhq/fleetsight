-- Streamax N9M recorders send their mapped values under flespi's standard parameter names as sent,
-- so their defaults read those names. Nothing is renamed: the names intake reads are already theirs.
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
    ('n9m', 'power', 7, 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug', NULL)
  ) AS d(protocol, id, position, name, type, formula, unit, icon, digital)
  WHERE d.protocol IS NULL OR d.protocol = $1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.seeded_sensors() RETURNS TABLE (kind text, id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p, 'gps'), d.* FROM unnest(ARRAY[NULL, 'teltonika', 'jt808', 'howen', 'n9m']) p, app.default_sensors(p) d
  UNION ALL SELECT 'named', d.* FROM app.default_sensors(NULL) d
  UNION ALL VALUES
    ('named', 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('named', 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('named', 'odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)
$$;
