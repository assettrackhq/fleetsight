import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db } from '../../db/client.js';
import { acrossOrgs, withOrg } from '../../db/org.js';
import {
  driver,
  driverAssignment,
  driverGroup,
  driverGroupMember,
  organization,
  vehicle,
} from '../../db/schema.js';
import { alertDriverMatches, requireDriverPermission } from '../alerts/index.js';
import { currentDriverScope, temporalDrivers } from './scopes.js';

describe('driver scopes', () => {
  it('distinguishes temporal assignment, live group membership and organisations', async () => {
    await acrossOrgs(() => db.insert(organization).values({ id: 'other', name: 'Other' }));
    await withOrg('other', async () => {
      await db
        .insert(vehicle)
        .values({ id: 'other-unit', ident: 'other-unit', name: 'Other unit' });
      await db.insert(driver).values({ id: 'foreign', name: 'Foreign' });
      await db.insert(driverGroup).values({ id: 'other-group', name: 'Other' });
      await db.insert(driverGroupMember).values({ groupId: 'other-group', driverId: 'foreign' });
    });
    await db.insert(vehicle).values({ id: 'scope-unit', ident: 'scope-unit', name: 'Scope unit' });
    await db.insert(driver).values([
      { id: 'active', name: 'Active', status: 'active' },
      { id: 'out', name: 'Out', status: 'left' },
    ]);
    await db.insert(driverGroup).values([
      { id: 'fleet-a', name: 'Fleet A' },
      { id: 'fleet-b', name: 'Fleet B' },
    ]);
    await db.insert(driverGroupMember).values([
      { groupId: 'fleet-a', driverId: 'active' },
      { groupId: 'fleet-a', driverId: 'out' },
      { groupId: 'fleet-b', driverId: 'active' },
    ]);
    await db.insert(driverAssignment).values([
      {
        id: 'old-driver',
        vehicleId: 'scope-unit',
        driverId: 'out',
        source: 'app',
        beganAt: new Date('2026-01-01T08:00:00Z'),
        endedAt: new Date('2026-01-01T09:00:00Z'),
      },
      {
        id: 'whole-shift',
        vehicleId: 'scope-unit',
        driverId: 'active',
        source: 'tacho',
        beganAt: new Date('2026-01-01T09:00:00Z'),
        endedAt: new Date('2026-01-01T10:00:00Z'),
      },
    ]);
    const spans = await temporalDrivers(
      'scope-unit',
      Date.parse('2026-01-01T08:00:00Z'),
      Date.parse('2026-01-01T10:00:00Z'),
    );
    expect(spans.map((one) => [one.driverId, one.from, one.to, one.groupIds])).toEqual([
      [
        'active',
        Date.parse('2026-01-01T09:00:00Z'),
        Date.parse('2026-01-01T10:00:00Z'),
        ['fleet-a', 'fleet-b'],
      ],
    ]);
    expect(
      await alertDriverMatches(
        { driverIds: ['active'] },
        'scope-unit',
        new Date('2026-01-01T08:59:59Z'),
      ),
    ).toBe(false);
    expect(
      await alertDriverMatches(
        { driverIds: ['active'] },
        'scope-unit',
        new Date('2026-01-01T09:00:00Z'),
      ),
    ).toBe(true);
    expect(
      await alertDriverMatches(
        { driverIds: ['out'] },
        'scope-unit',
        new Date('2026-01-01T09:00:00Z'),
      ),
    ).toBe(false);
    const current = await currentDriverScope({
      driverGroupIds: ['fleet-a', 'fleet-b', 'other-group'],
    });
    expect([...current].map(([id, groups]) => [id, [...groups]])).toEqual([
      ['active', ['fleet-a', 'fleet-b']],
    ]);
    expect(current.get('other-group')).toBeUndefined();
    expect([...(await currentDriverScope({ driverIds: ['active', 'out'] })).keys()]).toEqual([
      'active',
    ]);
    expect(
      (await currentDriverScope({ driverIds: ['active'], driverGroupIds: ['fleet-b'] })).get(
        'active',
      ),
    ).toEqual(new Set(['*', 'fleet-b']));
    await db
      .update(driver)
      .set({ erasedAt: new Date(), status: 'left' })
      .where(eq(driver.id, 'active'));
    expect(await currentDriverScope({ driverGroupIds: ['fleet-a', 'fleet-b'] })).toEqual(new Map());
    await db
      .update(driverGroup)
      .set({ deletedAt: new Date() })
      .where(eq(driverGroup.id, 'fleet-a'));
    expect(await currentDriverScope({ driverGroupIds: ['fleet-a'] })).toEqual(new Map());
    await withOrg('other', async () => {
      expect([...(await currentDriverScope({ driverGroupIds: ['other-group'] })).keys()]).toEqual([
        'foreign',
      ]);
      expect(
        await temporalDrivers(
          'other-unit',
          Date.parse('2026-01-01T08:00:00Z'),
          Date.parse('2026-01-01T10:00:00Z'),
        ),
      ).toEqual([]);
    });
    await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, 'scope-unit'));
  });
  it('refuses personal scopes without drivers.read, including an API key', () => {
    const scoped = { units: { driverGroupIds: ['fleet-a'] } };
    expect(requireDriverPermission(scoped, 'viewer')?.forbidden).toBe(true);
    expect(requireDriverPermission(scoped, 'owner')).toBeNull();
    expect(requireDriverPermission(scoped)?.forbidden).toBe(true);
    expect(requireDriverPermission({}, 'viewer')).toBeNull();
  });
});
