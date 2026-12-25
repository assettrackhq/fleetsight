import { describe, expect, it } from 'vitest';
import type { Driver, DriverAssignment } from '@/api/schema';
import {
  assignmentBody,
  assignmentPatch,
  driverBody,
  driverError,
  driverPatch,
  identBody,
  refreshedDriver,
} from './drafts';
import { driverListQuery, SOURCE_LABELS, STATUS_FILTERS } from './labels';

const driver: Driver = {
  id: 'd1',
  name: 'Ada Driver',
  employeeNumber: 'E-7',
  status: 'active',
  trackingSince: '2025-01-02',
  erasedAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
};

const manual: DriverAssignment = {
  id: 'a1',
  driverId: 'd1',
  vehicleId: 'v1',
  vehicleName: 'Van 1',
  beganAt: '2026-01-01T08:00:00.000Z',
  endedAt: null,
  source: 'manual',
};

describe('driver form drafts', () => {
  it('sends only changed fields and clears an emptied optional field', () => {
    expect(
      driverPatch(
        { name: 'Ada Driver', employeeNumber: 'E-7', trackingSince: '2025-01-02' },
        driver,
      ),
    ).toBeNull();
    expect(
      driverPatch(
        { name: ' Ada Driver ', employeeNumber: '', trackingSince: '2025-01-02' },
        driver,
      ),
    ).toEqual({ employeeNumber: null });
    expect(
      driverPatch(
        { name: 'Ada Lovelace', employeeNumber: 'E-7', trackingSince: '2026-01-01' },
        driver,
      ),
    ).toEqual({ name: 'Ada Lovelace', trackingSince: '2026-01-01' });
  });

  it('keeps a dirty draft through a changed poll and adopts a clean server answer', () => {
    const edited = { name: 'Unsaved person', employeeNumber: 'E-9', trackingSince: '2026-01-01' };
    expect(refreshedDriver(driver, edited, { ...driver, name: 'Server person' })).toEqual({
      base: driver,
      draft: edited,
    });
    const clean = { name: 'Ada Driver', employeeNumber: 'E-7', trackingSince: '2025-01-02' };
    expect(refreshedDriver(driver, clean, { ...driver, status: 'left' })).toEqual({
      base: { ...driver, status: 'left' },
      draft: clean,
    });
  });

  it('requires a name and trims the create body without inventing optional fields', () => {
    expect(driverError({ name: ' ', employeeNumber: '', trackingSince: '' })).toContain('name');
    expect(driverBody({ name: ' Ada ', employeeNumber: '', trackingSince: '' })).toEqual({
      name: 'Ada',
    });
    expect(
      driverBody({ name: 'Ada', employeeNumber: ' E-8 ', trackingSince: '2026-02-03' }),
    ).toEqual({ name: 'Ada', employeeNumber: 'E-8', trackingSince: '2026-02-03' });
  });

  it('asks a tachograph card for its issuing state and omits card-only fields for keys', () => {
    const card = identBody({
      kind: 'tacho_card',
      value: 'PL12345678901234',
      issuingState: '',
      expiresOn: '',
    });
    expect(card.body).toBeNull();
    expect(card.error).toContain('issuing state');
    expect(
      identBody({
        kind: 'tacho_card',
        value: 'PL12345678901234',
        issuingState: 'PL',
        expiresOn: '2027-05-06',
      }).body,
    ).toEqual({
      kind: 'tacho_card',
      value: 'PL12345678901234',
      issuingState: 'PL',
      expiresOn: '2027-05-06',
    });
    expect(
      identBody({
        kind: 'rfid',
        value: 'KEY-2',
        issuingState: 'PL',
        expiresOn: '2027-05-06',
      }).body,
    ).toEqual({ kind: 'rfid', value: 'KEY-2' });
  });
});

describe('assignment drafts and list filters', () => {
  it('validates a manual assignment body and patches only changed times', () => {
    expect(assignmentBody({ vehicleId: '', beganAt: '', endedAt: '' }).error).toContain('vehicle');
    expect(assignmentBody({ vehicleId: 'v1', beganAt: '', endedAt: '' }).error).toContain('began');
    expect(
      assignmentBody({
        vehicleId: 'v1',
        beganAt: '2026-01-01T08:00:00.000Z',
        endedAt: '',
      }).body,
    ).toEqual({ vehicleId: 'v1', beganAt: '2026-01-01T08:00:00.000Z' });
    expect(
      assignmentPatch(
        { vehicleId: 'v1', beganAt: '2026-01-01T08:00:00.000Z', endedAt: '' },
        manual,
      ),
    ).toBeNull();
    expect(
      assignmentPatch(
        { vehicleId: 'v1', beganAt: '2026-01-01T09:00:00.000Z', endedAt: '' },
        manual,
      ),
    ).toEqual({ beganAt: '2026-01-01T09:00:00.000Z' });
    expect(
      assignmentPatch(
        {
          vehicleId: 'v1',
          beganAt: '2026-01-01T08:00:00.000Z',
          endedAt: '2026-01-02T08:00:00.000Z',
        },
        manual,
      ),
    ).toEqual({ endedAt: '2026-01-02T08:00:00.000Z' });
  });

  it('puts search and active/left filtering into the typed list query', () => {
    expect(driverListQuery(undefined, 'all', 1, 25)).toEqual({ page: '1', pageSize: '25' });
    expect(driverListQuery('ada', 'left', 2, 10)).toEqual({
      q: 'ada',
      status: 'left',
      page: '2',
      pageSize: '10',
    });
    expect(STATUS_FILTERS.map((choice) => choice.value)).toEqual(['all', 'active', 'left']);
    expect(SOURCE_LABELS.tacho).toBe('Tachograph');
  });
});
