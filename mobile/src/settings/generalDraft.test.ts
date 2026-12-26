import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import { UNIT_COLORS, UNIT_ICONS, type Unit, type VehicleRow } from '@/api/schema';
import {
  applyTripPatch,
  applyUnitAnswer,
  type GeneralDraft,
  generalDraft,
  generalPatch,
  INSTALL_DEFAULT,
  settingsDirty,
  tripDraft,
  tripPatch,
  tripProvenance,
  UNIT_SETTING,
  unitPatchBody,
} from './generalDraft';

const makeUnit = (): Unit => ({
  ...fixtureUnit(1),
  trip: {
    settings: {
      detection: 'speed',
      movingKmh: 5,
      stillSeconds: 60,
      minMovingSeconds: 60,
      shortestSeconds: 300,
      leastKm: 0.1,
      idleShortestSeconds: 300,
      gapMinutes: 30,
    },
    own: ['movingKmh'],
    ignitionSensor: true,
  },
});

const rowOf = (unit: Unit): VehicleRow => ({
  ...unit,
});

describe('unit appearance values', () => {
  it('come from the contract UnitPatch icon and color enums', () => {
    const contract = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../../packages/contract/openapi.json'), 'utf8'),
    ) as {
      components: {
        schemas: {
          UnitPatch: {
            properties: {
              icon: { enum: string[] };
              color: { enum: string[] };
            };
          };
        };
      };
    };
    const properties = contract.components.schemas.UnitPatch.properties;
    expect(UNIT_ICONS).toEqual(properties.icon.enum);
    expect(UNIT_COLORS).toEqual(properties.color.enum);
  });
});

describe('exact top-level unit patch', () => {
  it('sends one changed field and nothing else', () => {
    const unit = makeUnit();
    const draft = { ...generalDraft(unit), name: 'New name' };
    expect(unitPatchBody(unit, draft, tripDraft(unit))).toEqual({
      body: { name: 'New name' },
      error: null,
    });
  });

  it('sends several changed fields without the unchanged ones', () => {
    const unit = makeUnit();
    const draft: GeneralDraft = {
      ...generalDraft(unit),
      name: 'New name',
      plate: 'NEW-1',
      vin: 'NEWVIN',
      model: 'New model',
      ident: 'new-ident',
      icon: 'truck',
      color: 'red',
      protocol: 'teltonika',
    };
    expect(generalPatch(unit, draft)).toEqual({
      name: 'New name',
      plate: 'NEW-1',
      vin: 'NEWVIN',
      model: 'New model',
      ident: 'new-ident',
      icon: 'truck',
      color: 'red',
      protocol: 'teltonika',
    });
    expect(unitPatchBody(unit, draft, tripDraft(unit))).toEqual({
      body: {
        name: 'New name',
        plate: 'NEW-1',
        vin: 'NEWVIN',
        model: 'New model',
        ident: 'new-ident',
        icon: 'truck',
        color: 'red',
        protocol: 'teltonika',
      },
      error: null,
    });
  });

  it('sends {} and is not dirty when nothing changed', () => {
    const unit = makeUnit();
    const general = generalDraft(unit);
    const trip = tripDraft(unit);
    expect(generalPatch(unit, general)).toEqual({});
    expect(unitPatchBody(unit, general, trip)).toEqual({ body: {}, error: null });
    expect(settingsDirty(unit, general, trip)).toBe(false);
  });

  it('trims typed text and does not send a whitespace-only change', () => {
    const unit = makeUnit();
    const draft = { ...generalDraft(unit), name: ` ${unit.name} ` };
    expect(generalPatch(unit, draft)).toEqual({});
  });
});

describe('trip patch, clearing and provenance', () => {
  it('sends only changed trip keys and sends null for a cleared value', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.values.movingKmh = '7';
    draft.values.gapMinutes = '';
    expect(tripPatch(unit, draft)).toEqual({
      trip: { movingKmh: 7, gapMinutes: null },
      error: null,
    });
  });

  it('omits detection when the unit has no ignition sensor, whatever the draft says', () => {
    const unit = makeUnit();
    unit.trip.ignitionSensor = false;
    const draft = tripDraft(unit);
    draft.detection = 'ignition';
    expect(tripPatch(unit, draft)).toEqual({ trip: {}, error: null });
    expect(settingsDirty(unit, generalDraft(unit), draft)).toBe(false);
  });

  it('keeps an ignition detection change when the unit has the sensor', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.detection = 'ignition';
    expect(tripPatch(unit, draft)).toEqual({
      trip: { detection: 'ignition' },
      error: null,
    });
  });

  it('refuses an unparseable number locally without sending other trip changes', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.values.movingKmh = '7';
    draft.values.gapMinutes = 'soon';
    expect(tripPatch(unit, draft)).toEqual({
      trip: {},
      error: 'Gap minutes must be a number.',
    });
    expect(unitPatchBody(unit, { ...generalDraft(unit), name: 'New' }, draft)).toEqual({
      body: {},
      error: 'Gap minutes must be a number.',
    });
  });

  it('marks own values as unit settings and others as install defaults', () => {
    const unit = makeUnit();
    expect(tripProvenance(unit, 'movingKmh')).toBe(UNIT_SETTING);
    expect(tripProvenance(unit, 'gapMinutes')).toBe(INSTALL_DEFAULT);
  });

  it('clearing drops the own mark and a fresh server read restores the install value', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    const cleared = applyTripPatch(unit.trip, { movingKmh: null });
    expect(cleared.own).not.toContain('movingKmh');
    expect(cleared.settings.movingKmh).toBe(9);
    const fresh: Unit = {
      ...unit,
      trip: { ...unit.trip, settings: { ...unit.trip.settings, movingKmh: 5 }, own: [] },
    };
    expect(tripDraft(fresh).values.movingKmh).toBe('5');
    expect(tripProvenance(fresh, 'movingKmh')).toBe(INSTALL_DEFAULT);
  });

  it('a new value adds its own mark and keeps other own marks in contract order', () => {
    const unit = makeUnit();
    const updated = applyTripPatch(unit.trip, { gapMinutes: 45, movingKmh: null });
    expect(updated.settings.gapMinutes).toBe(45);
    expect(updated.own).toEqual(['gapMinutes']);
  });
});

describe('accepted server answer', () => {
  it('consumes the exact vehicle row answer and leaves unrelated unit data intact', () => {
    const unit = makeUnit();
    const answer = { ...rowOf(unit), name: 'Server name', plate: 'SERVER', icon: 'truck' as const };
    const next = applyUnitAnswer(unit, answer, { movingKmh: 7 });
    expect(next.name).toBe('Server name');
    expect(next.plate).toBe('SERVER');
    expect(next.icon).toBe('truck');
    expect(next.status).toBe(unit.status);
    expect(next.trip.settings.movingKmh).toBe(7);
    expect(next.trip.own).toContain('movingKmh');
  });
});
