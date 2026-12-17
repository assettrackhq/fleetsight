-- A device's parameters are stored under <protocol>.<native id>, value as sent; meaning lives in sensors.
-- The defaults a unit starts with depend on its protocol. A protocol nobody named gets the GPS ones.
CREATE FUNCTION app.default_sensors(protocol text) RETURNS TABLE (id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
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
    ('howen', 'odometer', 6, 'Odometer', 'mileage', 'howen.statistics.total / 1000', 'km', 'milestone', NULL)
  ) AS d(protocol, id, position, name, type, formula, unit, icon, digital)
  WHERE d.protocol IS NULL OR d.protocol = $1
$$;--> statement-breakpoint
-- Positional, as in 0019: a bare `unit` would name a column of app.default_sensors().
CREATE OR REPLACE FUNCTION app.seed_sensors(org text, unit text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
  SELECT $1, $2, d.id, d.position, d.name, d.type, d.formula, d.unit, d.icon, d.digital
  FROM vehicle v, app.default_sensors(coalesce(v.protocol, v.expected_protocol)) d
  WHERE v.id = $2
  ON CONFLICT DO NOTHING
$$;--> statement-breakpoint
DROP FUNCTION app.default_sensors();--> statement-breakpoint
-- Every set a unit is seeded with, by kind: the GPS one, each protocol's, and `named`, the seven
-- seeded before parameters were raw.
CREATE FUNCTION app.seeded_sensors() RETURNS TABLE (kind text, id text, "position" integer, name text, type text, formula text, unit text, icon text, digital jsonb)
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p, 'gps'), d.* FROM unnest(ARRAY[NULL, 'teltonika', 'jt808', 'howen']) p, app.default_sensors(p) d
  UNION ALL SELECT 'named', d.* FROM app.default_sensors(NULL) d
  UNION ALL VALUES
    ('named', 'ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
      '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
    ('named', 'signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
    ('named', 'odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)
$$;--> statement-breakpoint
-- A unit heard or set to speak `speaks` gets its defaults while its sensors are exactly one seeded set
-- nobody changed and it follows no template, whose entries it reads in place of its own. Replacing the
-- `named` seven, each default also reads the old name, which a history no migration renamed still holds.
-- True when the sensors changed.
CREATE FUNCTION app.learn_sensors(of_org text, of_unit text, speaks text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE was text;
BEGIN
  SELECT k.kind INTO was FROM (SELECT DISTINCT o.kind FROM app.seeded_sensors() o) k
  WHERE NOT EXISTS (SELECT 1 FROM vehicle v WHERE v.id = of_unit AND v.sensor_template_id IS NOT NULL)
    AND (SELECT count(*) FROM sensor s WHERE s.vehicle_id = of_unit)
      = (SELECT count(*) FROM app.seeded_sensors() o WHERE o.kind = k.kind)
    AND NOT EXISTS (
      SELECT 1 FROM sensor s WHERE s.vehicle_id = of_unit AND NOT (
        s.calibration = '[]'::jsonb AND s.intervals = '[]'::jsonb AND s.shown
        AND s.min IS NULL AND s.max IS NULL AND s.validator IS NULL AND s.unavailable IS NULL AND s.channel IS NULL
        AND EXISTS (
          SELECT 1 FROM app.seeded_sensors() o WHERE o.kind = k.kind
            AND (o.id, o.position, o.name, o.type, o.formula, o.unit, o.icon, o.digital)
              IS NOT DISTINCT FROM (s.id, s.position, s.name, s.type, s.formula, s.unit, s.icon, s.digital))));
  IF was IS NULL OR was = coalesce(speaks, 'gps') THEN RETURN false; END IF;
  DELETE FROM sensor s WHERE s.vehicle_id = of_unit
    AND s.id NOT IN (SELECT d.id FROM app.default_sensors(speaks) d);
  INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
  SELECT of_org, of_unit, d.id, d.position, d.name, d.type,
    CASE WHEN o.formula IS NULL THEN d.formula ELSE '(' || d.formula || ') ?? ' || o.formula END,
    d.unit, d.icon, d.digital
  FROM app.default_sensors(speaks) d
  LEFT JOIN app.seeded_sensors() o ON was = 'named' AND o.kind = 'named' AND o.id = d.id AND d.type <> 'system'
  ON CONFLICT (vehicle_id, id) DO UPDATE SET position = excluded.position, name = excluded.name,
    type = excluded.type, formula = excluded.formula, unit = excluded.unit, icon = excluded.icon,
    digital = excluded.digital;
  RETURN true;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.seed_sensor_templates(org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sensor_template (org_id, id, name) VALUES
    (org, 'eh26', 'JT/T 808 EH26'),
    (org, 'fmb920', 'Teltonika FMB920'),
    (org, 'fmb130', 'Teltonika FMB130'),
    (org, 'fmc130', 'Teltonika FMC130')
  ON CONFLICT (org_id, id) DO NOTHING;
  INSERT INTO sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon, digital)
  SELECT org, t.template, e.id, e.position, e.name, e.type, e.formulas, e.unit, e.icon, e.digital
  FROM (VALUES ('eh26', 'jt808'), ('fmb920', 'fmb'), ('fmb130', 'fmb130'), ('fmc130', 'fmb130')) t(template, kind)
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
    ('fmb130', 'temperature', 6, 'Temperature', 'custom', ARRAY['signed(teltonika.72, 32) * 0.1'], '°C', 'thermometer', NULL)
  ) e(kind, id, position, name, type, formulas, unit, icon, digital)
    ON e.kind = t.kind OR (t.kind = 'fmb130' AND e.kind = 'fmb')
  ON CONFLICT (org_id, template_id, id) DO NOTHING
$$;--> statement-breakpoint
-- What intake named each value before, per protocol, and the raw key it came from. `truth` was a
-- boolean of a 0/1 value; `factor` multiplies the old value back to the raw one; `wrap` is the range
-- of a signed value sent in that many bytes; `expr` is what a formula reads in place of the old name.
-- A row without `new` keeps its name in history: it lived only in a telemetry column, which along.ts
-- still reads under the old name, it can have come from more than one raw key (Jimi's 0xE8
-- sub-types; GNSS state, IO 69 or, on FMC6xx, 71), or its value cannot be taken back. A name not
-- listed was a split word or a joined string no formula rebuilds (docs/devices.md lists them).
CREATE FUNCTION app.param_renames() RETURNS TABLE (protocol text, old text, new text, truth boolean, factor numeric, wrap numeric, expr text)
LANGUAGE sql IMMUTABLE AS $$ VALUES
  ('teltonika', 'engine.ignition.status', 'teltonika.239', true, NULL, NULL, '((teltonika.239 != 0) ?? engine.ignition.status)'),
  ('teltonika', 'movement.status', 'teltonika.240', true, NULL, NULL, '(teltonika.240 != 0)'),
  ('teltonika', 'external.powersource.voltage', 'teltonika.66', false, 1000, NULL, '(teltonika.66 * 0.001)'),
  ('teltonika', 'battery.voltage', 'teltonika.67', false, 1000, NULL, '(teltonika.67 * 0.001)'),
  ('teltonika', 'battery.current', 'teltonika.68', false, 1000, NULL, '(teltonika.68 * 0.001)'),
  ('teltonika', 'battery.level', 'teltonika.113', false, NULL, NULL, 'teltonika.113'),
  ('teltonika', 'segment.vehicle.mileage', 'teltonika.199', false, 1000, NULL, '(teltonika.199 * 0.001)'),
  ('teltonika', 'gsm.cellid', 'teltonika.205', false, NULL, NULL, 'teltonika.205'),
  ('teltonika', 'gsm.lac', 'teltonika.206', false, NULL, NULL, 'teltonika.206'),
  ('teltonika', 'gsm.operator.code', 'teltonika.241', false, NULL, NULL, 'teltonika.241'),
  ('teltonika', 'din.1', 'teltonika.1', true, NULL, NULL, '(teltonika.1 != 0)'),
  ('teltonika', 'din.2', 'teltonika.2', true, NULL, NULL, '(teltonika.2 != 0)'),
  ('teltonika', 'din.3', 'teltonika.3', true, NULL, NULL, '(teltonika.3 != 0)'),
  ('teltonika', 'din.4', 'teltonika.4', true, NULL, NULL, '(teltonika.4 != 0)'),
  ('teltonika', 'dout.1', 'teltonika.179', true, NULL, NULL, '(teltonika.179 != 0)'),
  ('teltonika', 'dout.2', 'teltonika.180', true, NULL, NULL, '(teltonika.180 != 0)'),
  ('teltonika', 'ain.1', 'teltonika.9', false, 1000, NULL, '(teltonika.9 * 0.001)'),
  ('teltonika', 'ain.2', 'teltonika.10', false, 1000, NULL, '(teltonika.10 * 0.001)'),
  ('teltonika', 'position.pdop', 'teltonika.181', false, 10, NULL, '(teltonika.181 * 0.1)'),
  ('teltonika', 'position.hdop', 'teltonika.182', false, 10, NULL, '(teltonika.182 * 0.1)'),
  ('teltonika', 'sleep.mode.enum', 'teltonika.200', false, NULL, NULL, 'teltonika.200'),
  ('teltonika', 'sensor.temperature.1', 'teltonika.72', false, 10, 4294967296, '(signed(teltonika.72, 32) * 0.1)'),
  ('teltonika', 'sensor.temperature.2', 'teltonika.73', false, 10, 4294967296, '(signed(teltonika.73, 32) * 0.1)'),
  ('teltonika', 'sensor.temperature.3', 'teltonika.74', false, 10, 4294967296, '(signed(teltonika.74, 32) * 0.1)'),
  ('teltonika', 'sensor.temperature.4', 'teltonika.75', false, 10, 4294967296, '(signed(teltonika.75, 32) * 0.1)'),
  ('teltonika', 'ble.sensor.temperature.1', 'teltonika.25', false, 100, 65536, '(signed(teltonika.25, 16) * 0.01)'),
  ('teltonika', 'ble.sensor.temperature.2', 'teltonika.26', false, 100, 65536, '(signed(teltonika.26, 16) * 0.01)'),
  ('teltonika', 'ble.sensor.temperature.3', 'teltonika.27', false, 100, 65536, '(signed(teltonika.27, 16) * 0.01)'),
  ('teltonika', 'ble.sensor.temperature.4', 'teltonika.28', false, 100, 65536, '(signed(teltonika.28, 16) * 0.01)'),
  ('teltonika', 'idle.status', 'teltonika.251', true, NULL, NULL, '(teltonika.251 != 0)'),
  ('teltonika', 'can.fuel.level', 'teltonika.89', false, NULL, NULL, 'teltonika.89'),
  ('teltonika', 'can.fuel.volume', 'teltonika.84', false, 10, NULL, '(teltonika.84 * 0.1)'),
  ('teltonika', 'can.fuel.consumed', 'teltonika.83', false, 10, NULL, '(teltonika.83 * 0.1)'),
  ('teltonika', 'can.engine.rpm', 'teltonika.85', false, NULL, NULL, 'teltonika.85'),
  ('teltonika', 'can.vehicle.mileage', 'teltonika.87', false, 1000, NULL, '(teltonika.87 * 0.001)'),
  ('teltonika', 'overspeeding.speed', 'teltonika.255', false, NULL, NULL, 'teltonika.255'),
  ('teltonika', 'absolute.acceleration', 'teltonika.254', false, NULL, NULL, 'teltonika.254'),
  ('teltonika', 'ble.beacons', 'teltonika.385', false, NULL, NULL, 'teltonika.385'),
  ('teltonika', 'vehicle.mileage', NULL, false, NULL, NULL, '((teltonika.16 * 0.001) ?? vehicle.mileage)'),
  ('teltonika', 'gsm.signal.level', NULL, false, NULL, NULL, '(teltonika.21 ?? gsm.signal.level)'),
  ('teltonika', 'gnss.state.enum', NULL, false, NULL, NULL, '(gnss.state.enum ?? teltonika.69 ?? teltonika.71)'),
  ('teltonika', 'harsh.cornering.angle', NULL, false, NULL, NULL, '(if(teltonika.253 == 3, teltonika.254) ?? harsh.cornering.angle)'),
  ('teltonika', 'trip.status', NULL, false, NULL, NULL, '((teltonika.250 != 0) ?? trip.status)'),
  ('jt808', 'alarm.bitmask', 'jt808.alarm', false, NULL, NULL, 'jt808.alarm'),
  ('jt808', 'status.bitmask', 'jt808.status', false, NULL, NULL, 'jt808.status'),
  ('jt808', 'fuel.volume', 'jt808.0x02', false, 10, NULL, '(jt808.0x02 / 10)'),
  ('jt808', 'tachograph.speed', 'jt808.0x03', false, 10, NULL, '(jt808.0x03 / 10)'),
  ('jt808', 'alarm.event.id', 'jt808.0x04', false, NULL, NULL, 'jt808.0x04'),
  ('jt808', 'vehicle.signal.bitmask', 'jt808.0x25', false, NULL, NULL, 'jt808.0x25'),
  ('jt808', 'io.bitmask', 'jt808.0x2a', false, NULL, NULL, 'jt808.0x2a'),
  ('jt808', 'video.alarm.bitmask', 'jt808.0x14', false, NULL, NULL, 'jt808.0x14'),
  ('jt808', 'video.signal.lost.bitmask', 'jt808.0x15', false, NULL, NULL, 'jt808.0x15'),
  ('jt808', 'video.obstructed.bitmask', 'jt808.0x16', false, NULL, NULL, 'jt808.0x16'),
  ('jt808', 'storage.fault.bitmask', 'jt808.0x17', false, NULL, NULL, 'jt808.0x17'),
  ('jt808', 'engine.ignition.status', NULL, false, NULL, NULL, '(bit(jt808.status, 1) ?? engine.ignition.status)'),
  ('jt808', 'vehicle.mileage', NULL, false, NULL, NULL, '((jt808.0x01 / 10) ?? vehicle.mileage)'),
  ('jt808', 'gsm.signal.level', NULL, false, NULL, NULL, '(jt808.0xe8_0x2003_4 ?? jt808.0x30 ?? gsm.signal.level)'),
  ('jt808', 'battery.voltage', NULL, false, NULL, NULL, '(((jt808.0xe8_0x2003_3 ?? jt808.0xe8_0x2005_0x0001) / 100) ?? battery.voltage)'),
  ('jt808', 'external.powersource.voltage', NULL, false, NULL, NULL, '((jt808.0xe8_0x2003_5 / 100) ?? (jt808.0xe8_0x2005_0x2001 / 10) ?? external.powersource.voltage)'),
  ('jt808', 'ain.0', NULL, false, NULL, NULL, '(bits(jt808.0x2b, 1, 16) ?? ain.0)'),
  ('jt808', 'ain.1', NULL, false, NULL, NULL, '(bits(jt808.0x2b, 17, 16) ?? ain.1)'),
  ('jt808', 'door.lock.status', NULL, false, NULL, NULL, '(bit(jt808.status, 13) ?? door.lock.status)'),
  ('howen', 'engine.ignition.status', 'howen.basic.acc', false, NULL, NULL, '(howen.basic.acc ?? engine.ignition.status)'),
  ('howen', 'howen.brake.status', 'howen.basic.brake', false, NULL, NULL, 'howen.basic.brake'),
  ('howen', 'howen.turn.left.status', 'howen.basic.turn_left', false, NULL, NULL, 'howen.basic.turn_left'),
  ('howen', 'howen.turn.right.status', 'howen.basic.turn_right', false, NULL, NULL, 'howen.basic.turn_right'),
  ('howen', 'howen.reverse.status', 'howen.basic.reverse', false, NULL, NULL, 'howen.basic.reverse'),
  ('howen', 'howen.doors.bitmask', 'howen.basic.doors', false, NULL, NULL, 'howen.basic.doors'),
  ('howen', 'howen.position.accuracy', 'howen.location.accuracy', false, NULL, NULL, 'howen.location.accuracy'),
  ('howen', 'howen.mileage.today', 'howen.statistics.today', false, 1000, NULL, '(howen.statistics.today / 1000)'),
  ('howen', 'howen.gsm.signal.level', 'howen.network.signal', false, NULL, NULL, 'howen.network.signal'),
  ('howen', 'vehicle.mileage', NULL, false, NULL, NULL, '((howen.statistics.total / 1000) ?? vehicle.mileage)')
$$;--> statement-breakpoint
-- Each name is replaced once, and no `expr` holds another row's old name, so the order does not
-- matter. A formula that already reads a name's fallback keeps it, so a second pass changes nothing.
CREATE FUNCTION app.renamed(formula text, speaks text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m record;
BEGIN
  FOR m IN SELECT * FROM app.param_renames() r WHERE r.protocol = speaks LOOP
    IF strpos(m.expr, m.old) = 0 OR strpos(formula, m.expr) = 0 THEN
      formula := regexp_replace(formula,
        '(?<![A-Za-z0-9_.$])' || replace(m.old, '.', '\.') || '(?![A-Za-z0-9_.])', m.expr, 'g');
    END IF;
  END LOOP;
  RETURN formula;
END $$;--> statement-breakpoint
-- One unit's stored parameters move to their raw keys on the raw scale and, with `formulas`, its
-- sensors read them anew. Run below for every unit whose protocol is known, and for any other when
-- its protocol is first learned (domain/fleet/protocol.ts).
CREATE FUNCTION app.rename_params(of_unit text, speaks text, formulas boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u record; k record;
BEGIN
  SELECT v.org_id, v.ident INTO u FROM vehicle v WHERE v.id = of_unit;
  IF NOT FOUND OR speaks IS NULL THEN RETURN; END IF;
  -- A raw key already stored at the same moment wins, and that row keeps its old name.
  UPDATE sensor_change c SET key = m.new, value = CASE
      WHEN m.truth AND jsonb_typeof(c.value) = 'boolean' THEN to_jsonb((c.value = 'true'::jsonb)::int)
      WHEN m.factor IS NOT NULL AND jsonb_typeof(c.value) = 'number' THEN to_jsonb(
        round((c.value #>> '{}')::numeric * m.factor)
        + CASE WHEN m.wrap IS NOT NULL AND (c.value #>> '{}')::numeric < 0 THEN m.wrap ELSE 0 END)
      ELSE c.value END
    FROM app.param_renames() m
    WHERE c.ident = u.ident AND c.org_id = u.org_id AND m.protocol = speaks AND m.old = c.key
      AND m.new IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM sensor_change d WHERE d.ident = c.ident AND d.key = m.new AND d.at = c.at);
  -- A digest is the md5 of the sorted keys joined by NUL, as keySets.ts writes it. Two sets that now
  -- hold the same keys become one, the oldest, and the messages of the other point at it. A digest is
  -- unique per unit, so the merged sets go before any set is rewritten.
  FOR k IN
    WITH n AS (
      SELECT p.id, r.keys, r.digest FROM param_keys p
      CROSS JOIN LATERAL (
        SELECT array_agg(s.n ORDER BY s.n COLLATE "C") AS keys,
          md5(string_agg(convert_to(s.n, 'UTF8'), '\x00'::bytea ORDER BY s.n COLLATE "C")) AS digest
        FROM (SELECT DISTINCT coalesce(m.new, x) AS n FROM unnest(p.keys) x
          LEFT JOIN app.param_renames() m ON m.protocol = speaks AND m.old = x) s
      ) r
      WHERE p.ident = u.ident AND p.org_id = u.org_id AND EXISTS (
        SELECT 1 FROM unnest(p.keys) x JOIN app.param_renames() m ON m.protocol = speaks AND m.old = x
          AND m.new IS NOT NULL)
    ), c AS (
      SELECT n.id, n.digest FROM n
      UNION
      SELECT p.id, p.digest FROM param_keys p JOIN n ON n.digest = p.digest
        WHERE p.ident = u.ident AND p.org_id = u.org_id
    ), merged AS (
      SELECT c.id, min(c.id) OVER (PARTITION BY c.digest) AS keeper FROM c
    )
    SELECT g.id, g.keeper, n.keys, n.digest FROM merged g LEFT JOIN n ON n.id = g.id
    ORDER BY g.id = g.keeper
  LOOP
    IF k.id <> k.keeper THEN
      UPDATE telemetry SET keys_id = k.keeper WHERE keys_id = k.id;
      DELETE FROM param_keys WHERE id = k.id;
    ELSIF k.keys IS NOT NULL THEN
      UPDATE param_keys SET keys = k.keys, digest = k.digest WHERE id = k.id;
    END IF;
  END LOOP;
  IF formulas THEN
    UPDATE sensor s SET formula = app.renamed(s.formula, speaks)
      WHERE s.vehicle_id = of_unit AND app.renamed(s.formula, speaks) <> s.formula;
  END IF;
END $$;--> statement-breakpoint
SET LOCAL ROLE fs_system;--> statement-breakpoint
CREATE TEMP TABLE unit_protocol ON COMMIT DROP AS
  SELECT org_id, id, ident, coalesce(protocol, expected_protocol) AS protocol FROM vehicle
  WHERE coalesce(protocol, expected_protocol) IS NOT NULL;--> statement-breakpoint
SELECT app.rename_params(id, protocol, true) FROM unit_protocol;--> statement-breakpoint
-- A seeded entry nobody changed, on a template no unit follows, reads no history: it takes the formula
-- a new organisation is seeded with.
UPDATE sensor_template_entry e SET formulas = ARRAY[c.clean]
  FROM (VALUES ('eh26', 'jt808'), ('fmb920', 'teltonika'), ('fmb130', 'teltonika'), ('fmc130', 'teltonika')) p(template, protocol),
  (VALUES
    ('jt808', 'ignition', 'engine.ignition.status', 'bit(jt808.status, 1)'),
    ('jt808', 'mileage', 'vehicle.mileage', 'jt808.0x01 / 10'),
    ('jt808', 'storage', 'storage.fault.bitmask != 0', 'jt808.0x17 != 0'),
    ('jt808', 'signal', 'gsm.signal.level', 'jt808.0x30'),
    ('teltonika', 'ignition', 'engine.ignition.status', 'teltonika.239 != 0'),
    ('teltonika', 'mileage', 'vehicle.mileage', 'teltonika.16 * 0.001'),
    ('teltonika', 'power', 'external.powersource.voltage', 'teltonika.66 * 0.001'),
    ('teltonika', 'battery', 'battery.voltage', 'teltonika.67 * 0.001'),
    ('teltonika', 'signal', 'gsm.signal.level', 'teltonika.21'),
    ('teltonika', 'input1', 'din.1', 'teltonika.1'),
    ('teltonika', 'temperature', 'sensor.temperature.1', 'signed(teltonika.72, 32) * 0.1')
  ) c(protocol, id, old, clean)
  WHERE e.template_id = p.template AND c.protocol = p.protocol AND e.id = c.id AND e.formulas = ARRAY[c.old]
    AND NOT EXISTS (SELECT 1 FROM vehicle v WHERE v.org_id = e.org_id AND v.sensor_template_id = e.template_id);--> statement-breakpoint
-- Any other entry reads the protocol of the units that follow its template, when they speak one; a
-- template nobody known follows reads the protocol its seeded id names, and any other is left alone.
UPDATE sensor_template_entry e
  SET formulas = ARRAY(SELECT app.renamed(f, p.protocol) FROM unnest(e.formulas) WITH ORDINALITY AS a(f, i) ORDER BY i)
  FROM (
    SELECT t.org_id, t.id, CASE WHEN f.n IS NULL THEN s.protocol WHEN f.n = 1 THEN f.protocol END AS protocol
    FROM sensor_template t
    LEFT JOIN (SELECT v.org_id, v.sensor_template_id, count(DISTINCT u.protocol) AS n, min(u.protocol) AS protocol
      FROM vehicle v JOIN unit_protocol u ON u.id = v.id GROUP BY v.org_id, v.sensor_template_id) f
      ON f.org_id = t.org_id AND f.sensor_template_id = t.id
    LEFT JOIN (VALUES ('eh26', 'jt808'), ('fmb920', 'teltonika'), ('fmb130', 'teltonika'), ('fmc130', 'teltonika')) s(template, protocol)
      ON s.template = t.id
  ) p
  WHERE e.org_id = p.org_id AND e.template_id = p.id AND p.protocol IS NOT NULL;--> statement-breakpoint
RESET ROLE;
