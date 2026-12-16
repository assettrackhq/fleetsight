// What a DDD file says about itself, read once when it arrives. Nothing here touches storage.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type {
  TachoCompleteness,
  TachoFile,
  TachoGeneration,
  TachoSignature,
} from '@fleetsight-core/contract';
import {
  type ActivityDay,
  type Card,
  type FullCardNumber,
  parseCard,
  parseVehicleUnit,
  type VehicleUnitDownload,
  type VerificationReport,
  verifyCard,
  verifyVehicleUnit,
} from 'dddparser';
import { DAY_MS } from '../../config/time.js';

/// One card in the driver slot of a VU, from insertion to withdrawal.
export type Session = { nation: string; number: string; began: Date; ended: Date | null };

/// A company lock the VU records, with its company card as `<nation>:<number>`.
export type Lock = {
  lockIn: Date | null;
  lockOut: Date | null;
  companyName: string;
  companyCard: string | null;
};

export type Reading = {
  kind: TachoFile['kind'];
  completeness: TachoCompleteness;
  generation: TachoGeneration | null;
  cardType: TachoFile['cardType'];
  signature: TachoSignature;
  warnings: string[];
  downloadedAt: Date | null;
  firstDay: string | null;
  lastDay: string | null;
  identity: TachoFile['identity'];
  sessions: Session[];
  locks: Lock[];
  downloadedBy: string | null;
  cardExpiresOn: string | null;
};

/// The package's `exports` names only its entry, so the version is read beside the resolved entry.
export const VERIFIER = (() => {
  const entry = createRequire(import.meta.url).resolve('dddparser');
  const pkg = JSON.parse(readFileSync(join(dirname(entry), '..', 'package.json'), 'utf8'));
  return `dddparser ${pkg.version}`;
})();

const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);
const dateOf = (value: string | null | undefined) => (value ? new Date(value) : null);
const cardKey = (card: FullCardNumber | null | undefined) =>
  card?.number.trim() ? `${card.nation?.trim() ?? ''}:${card.number.trim()}` : null;

function span(days: string[]): { firstDay: string | null; lastDay: string | null } {
  const sorted = [...days].sort();
  return { firstDay: sorted[0] ?? null, lastDay: sorted.at(-1) ?? null };
}

function signatureOf(report: VerificationReport | null): TachoSignature {
  if (!report || report.error) return 'unchecked';
  if (report.valid) return 'valid';
  const chains = report.generations.flatMap((g) => g.chain);
  return chains.some((step) => step.certificate === null) ? 'chain_incomplete' : 'invalid';
}

async function verified(check: () => Promise<VerificationReport>) {
  try {
    return await check();
  } catch {
    return null;
  }
}

/// A VU file starts with the answer to its first transfer request, 0x76 and the transfer type.
export const looksLikeVu = (bytes: Uint8Array) => bytes[0] === 0x76;

function vuCompleteness(download: VehicleUnitDownload): TachoCompleteness {
  const days = new Set(download.activities.map((d) => d.date));
  if (days.size === 0) return download.overview ? 'overview_only' : 'damaged';
  if (download.incomplete) return 'partial';
  const { begin, end } = download.overview?.downloadablePeriod ?? { begin: null, end: null };
  if (!begin || !end) return 'full';
  const first = Date.parse(begin.slice(0, 10));
  const last = Date.parse(end.slice(0, 10));
  for (let at = first; at <= last; at += DAY_MS)
    if (!days.has(new Date(at).toISOString().slice(0, 10))) return 'partial';
  return 'full';
}

async function readVu(bytes: Uint8Array, received: Date): Promise<Reading> {
  const download = parseVehicleUnit(bytes);
  const overview = download.overview;
  // A download the parser stopped inside fails verification whatever its signatures say, so its
  // signature is left unchecked rather than called invalid.
  const report = download.incomplete
    ? null
    : await verified(() => verifyVehicleUnit(download, { at: received }));
  const sessions: Session[] = [];
  for (const day of download.activities)
    for (const s of day.sessions) {
      const nation = blank(s.card?.nation);
      const number = blank(s.card?.number);
      const began = dateOf(s.insertionTime);
      if (s.slot !== 'driver' || s.card?.cardType !== 'driver' || !nation || !number || !began)
        continue;
      sessions.push({ nation, number, began, ended: dateOf(s.withdrawalTime) });
    }
  return {
    kind: 'vu',
    completeness: vuCompleteness(download),
    generation: download.generation,
    cardType: null,
    signature: signatureOf(report),
    warnings: download.warnings,
    downloadedAt: dateOf(overview?.currentDateTime),
    ...span(download.activities.map((d) => d.date)),
    identity: {
      vin: blank(overview?.vin),
      plate: blank(overview?.registration?.number),
      plateNation: blank(overview?.registration?.nation),
      cardNumber: null,
      cardNation: null,
    },
    sessions,
    locks: (overview?.companyLocks ?? []).map((lock) => ({
      lockIn: dateOf(lock.lockIn),
      lockOut: dateOf(lock.lockOut),
      companyName: lock.companyName.trim(),
      companyCard: cardKey(lock.companyCard),
    })),
    downloadedBy: cardKey(overview?.lastDownload?.card),
    cardExpiresOn: null,
  };
}

const cardGeneration = (card: Card): TachoGeneration =>
  card.gen2 ? (card.gen2Version === 2 ? 'gen2v2' : 'gen2') : 'gen1';

async function readCardFile(bytes: Uint8Array, received: Date): Promise<Reading> {
  const card = parseCard(bytes);
  const app = card.gen2 ?? card.gen1;
  const id = app.identification ?? card.gen1.identification;
  const report = await verified(() => verifyCard(bytes, { at: received }));
  return {
    kind: 'card',
    completeness: 'full',
    generation: cardGeneration(card),
    cardType: card.cardType,
    signature: signatureOf(report),
    warnings: card.warnings,
    downloadedAt: dateOf(card.gen2?.lastDownload),
    ...span((app.activity ?? []).map((d) => d.date)),
    identity: {
      vin: null,
      plate: null,
      plateNation: null,
      cardNumber: blank(id?.cardNumber),
      cardNation: blank(id?.issuingNation),
    },
    sessions: [],
    locks: [],
    downloadedBy: null,
    cardExpiresOn: id?.expiryDate?.slice(0, 10) ?? null,
  };
}

/// The days a card file records, from its newest application: a Gen2 card holds both, and the
/// Gen2 part is the one the card wrote last.
export function cardActivity(bytes: Uint8Array): ActivityDay[] {
  const card = parseCard(bytes);
  return (card.gen2 ?? card.gen1).activity ?? [];
}

/// A file that cannot be read is still a reading: kept as damaged, for a person to look at.
export async function readTacho(bytes: Uint8Array, received: Date): Promise<Reading> {
  const vu = looksLikeVu(bytes);
  try {
    return vu ? await readVu(bytes, received) : await readCardFile(bytes, received);
  } catch (error) {
    return {
      kind: vu ? 'vu' : 'card',
      completeness: 'damaged',
      generation: null,
      cardType: null,
      signature: 'unchecked',
      warnings: [error instanceof Error ? error.message : String(error)],
      downloadedAt: null,
      firstDay: null,
      lastDay: null,
      identity: { vin: null, plate: null, plateNation: null, cardNumber: null, cardNation: null },
      sessions: [],
      locks: [],
      downloadedBy: null,
      cardExpiresOn: null,
    };
  }
}
