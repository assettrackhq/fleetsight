// The ways a driver is recognised: a tachograph card, an iButton, an RFID key.
import type { DriverIdent } from '@fleetsight/contract';
import { DRIVER_IDENT_KINDS } from '@fleetsight/contract';
import { and, eq, isNull } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db, violatedUnique } from '../../db/client.js';
import { driver, driverIdent } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { atomically } from '../core/index.js';
import { dayField, type Refusal, refused } from './input.js';

type IdentRow = typeof driverIdent.$inferSelect;

export const identOut = (row: Omit<IdentRow, 'orgId'>): DriverIdent => ({
  id: row.id,
  kind: row.kind,
  value: row.value,
  issuingState: row.issuingState === '' ? null : row.issuingState,
  expiresOn: row.expiresOn,
  validFrom: row.validFrom.toISOString(),
  validTo: row.validTo?.toISOString() ?? null,
});

/// A tachograph card number is 16 characters (Annex IC, CardNumber): the driver's identification
/// followed by three indexes, consecutive, replacement and renewal. Padding is not part of it.
const CARD_NUMBER = /^[A-Z0-9]{1,16}$/;
/// Issuing states as the card and the VU write them: the distinguishing sign, `D`, `PL`, `EST`.
const STATE = /^[A-Z]{1,3}$/;

const ERASED_IDENT = 'this driver was erased; no ident can be added';

type Input = { kind?: unknown; value?: unknown; issuingState?: unknown; expiresOn?: unknown };

/** The new ident, a refusal, or undefined when there is no such driver. */
export async function addIdent(
  driverId: string,
  input: Input,
): Promise<DriverIdent | Refusal | undefined> {
  const [owner] = await db
    .select({ erasedAt: driver.erasedAt })
    .from(driver)
    .where(eq(driver.id, driverId));
  if (!owner) return undefined;
  if (owner.erasedAt) return { error: ERASED_IDENT };
  if (!(DRIVER_IDENT_KINDS as readonly unknown[]).includes(input.kind))
    return { error: `kind is one of ${DRIVER_IDENT_KINDS.join(', ')}` };
  const kind = input.kind as DriverIdent['kind'];
  if (typeof input.value !== 'string' || !input.value.trim())
    return { error: 'an ident needs a value' };
  let value = input.value.trim();
  let issuingState = '';
  let expiresOn: string | null = null;
  if (kind === 'tacho_card') {
    value = value.toUpperCase();
    if (!CARD_NUMBER.test(value))
      return { error: 'a tachograph card number is up to 16 letters and digits' };
    const state =
      typeof input.issuingState === 'string' ? input.issuingState.trim().toUpperCase() : '';
    if (!STATE.test(state))
      return { error: "a tachograph card needs its issuing state's sign, such as PL or D" };
    issuingState = state;
    const expiry = dayField(input.expiresOn, 'expiresOn');
    if (refused(expiry)) return expiry;
    expiresOn = expiry;
  } else {
    if (value.length > limits.text.longestName)
      return { error: `a key is at most ${limits.text.longestName} characters` };
    if (input.issuingState || input.expiresOn)
      return { error: 'only a tachograph card has an issuing state and an expiry' };
  }
  try {
    // The erasure deletes idents in its own transaction; with the driver's row locked here, an
    // ident cannot land after it and outlive the erasure.
    return await atomically(async () => {
      const [locked] = await db
        .select({ erasedAt: driver.erasedAt })
        .from(driver)
        .where(eq(driver.id, driverId))
        .for('update');
      if (!locked) return undefined;
      if (locked.erasedAt) return { error: ERASED_IDENT };
      const [row] = await db
        .insert(driverIdent)
        .values({ id: newId(), driverId, kind, value, issuingState, expiresOn })
        .returning();
      return identOut(row as IdentRow);
    });
  } catch (error) {
    if (violatedUnique(error) !== null)
      return { error: 'a current ident already has this value; end that one first' };
    throw error;
  }
}

/** The ended ident, a refusal when it has ended already, or undefined when there is none. */
export async function endIdent(
  driverId: string,
  identId: string,
): Promise<DriverIdent | Refusal | undefined> {
  const [row] = await db
    .select(columns(driverIdent))
    .from(driverIdent)
    .where(and(eq(driverIdent.id, identId), eq(driverIdent.driverId, driverId)));
  if (!row) return undefined;
  if (row.validTo) return { error: 'this ident has ended already' };
  const [ended] = await db
    .update(driverIdent)
    .set({ validTo: new Date() })
    .where(and(eq(driverIdent.id, identId), isNull(driverIdent.validTo)))
    .returning();
  return ended ? identOut(ended) : { error: 'this ident has ended already' };
}
