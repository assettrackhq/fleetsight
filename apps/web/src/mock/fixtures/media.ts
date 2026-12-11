import type { Layout, Media, MediaSource, ShareLink } from '@/api';

import { back, DAY, HOUR, pick } from './time.js';
import { units } from './units.js';

export const SOURCES: MediaSource[] = ['event', 'live', 'sd'];

export const media: Media[] = Array.from({ length: 26 }, (_, i) => {
  const u = pick(units, i + 1);
  const kind = i % 5 === 4 ? 'photo' : 'clip';
  return {
    id: `m${i + 1}`,
    ident: u.ident,
    vehicleId: u.id,
    vehicleName: u.name,
    eventId: i % 3 === 0 ? `e${i + 1}` : null,
    recordingId: null,
    kind,
    source: pick(SOURCES, i),
    channel: (i % 2) + 1,
    startedAt: back(i * 7 * HOUR),
    durationMs: kind === 'photo' ? 0 : (20 + (i % 5) * 15) * 1000,
    sizeBytes: kind === 'photo' ? 420_000 : (8 + (i % 6) * 5) * 1024 * 1024,
    status: i === 7 ? 'gone' : 'ready',
    contentType: kind === 'photo' ? 'image/jpeg' : 'video/mp4',
    fileName: `${u.name.replace(' ', '-').toLowerCase()}-ch${(i % 2) + 1}-${i + 1}.${kind === 'photo' ? 'jpg' : 'mp4'}`,
    expiresAt: back(-(30 - (i % 20)) * DAY),
    heldUntil: i === 3 ? back(-300 * DAY) : null,
    heldReason: i === 3 ? 'Claim 4412, insurer asked for the footage' : null,
    heldByName: i === 3 ? 'Alex Berg' : null,
    heldAt: i === 3 ? back(2 * DAY) : null,
    title: i === 4 ? 'Night delivery check' : null,
    shared: i % 6 === 1,
    story:
      i % 3 === 0
        ? { kind: 'event' as const, id: `e${i + 1}`, by: null, at: null }
        : pick(SOURCES, i) === 'sd'
          ? {
              kind: 'pull' as const,
              id: `pull-${i + 1}`,
              by: 'Kim Dahl',
              at: back(i * 7 * HOUR - HOUR),
            }
          : { kind: 'file' as const, id: `m${i + 1}`, by: null, at: null },
    eventType: i % 3 === 0 ? pick(['harsh_braking', 'speeding', 'collision'], i) : null,
  };
});
// Each item is its own only part, the way the server hands a story of one file.
for (const m of media) {
  const { parts: _nested, ...row } = m;
  m.parts = [row];
}
// A pull of both cameras, the way the server groups one.
{
  const lead = media.find((m) => m.story.kind === 'pull' && m.kind === 'clip');
  if (lead) {
    const { parts: _nested, ...row } = lead;
    lead.parts = [row, { ...row, id: `${row.id}b`, channel: row.channel === 1 ? 2 : 1 }];
  }
}
// The first item stands for a live recording of two cameras, the way the server groups one.
{
  const lead = media[0];
  if (lead && lead.kind === 'clip') {
    lead.source = 'live';
    lead.recordingId = 'rec-demo';
    lead.story = { kind: 'recording', id: 'rec-demo', by: 'Alex Berg', at: lead.startedAt };
    /// A part is a plain row, so the lead's own `parts` is dropped before copying it.
    const { parts: _nested, ...row } = lead;
    lead.parts = [row, { ...row, id: 'm1b', channel: 2, startedAt: back(-2000) }];
  }
}

export const layouts: Layout[] = [
  {
    id: 'l1',
    name: 'Morning run',
    updatedAt: back(3 * DAY),
    tiles: [
      { id: 't1', vehicleId: 'v1', channel: 1, span: 1 },
      { id: 't2', vehicleId: 'v2', channel: 1, span: 1 },
      { id: 't3', vehicleId: 'v3', channel: 1, span: 1 },
      { id: 't4', vehicleId: 'v5', channel: 1, span: 1 },
    ],
  },
  {
    id: 'l2',
    name: 'The yard',
    updatedAt: back(11 * DAY),
    tiles: [{ id: 't5', vehicleId: 'v4', channel: 2, span: 1 }],
  },
];

export const shares: ShareLink[] = [
  {
    id: 's1',
    token: 'f3k9x2',
    mediaId: 'm2',
    mediaIds: ['m2'],
    mediaName: media[1]!.fileName,
    createdBy: 'Alex Berg',
    createdAt: back(2 * DAY),
    expiresAt: back(-5 * DAY),
    revokedAt: null,
    opens: 3,
  },
  {
    id: 's2',
    token: 'q8w1e4',
    mediaId: 'm8',
    mediaIds: ['m8'],
    mediaName: media[7]!.fileName,
    createdBy: 'Sam Lind',
    createdAt: back(9 * DAY),
    expiresAt: back(2 * DAY),
    revokedAt: null,
    opens: 1,
  },
  {
    id: 's3',
    token: 'z5x2c7',
    mediaId: 'm12',
    mediaIds: ['m12'],
    mediaName: media[11]!.fileName,
    createdBy: 'Alex Berg',
    createdAt: back(20 * DAY),
    expiresAt: back(-9 * DAY),
    revokedAt: back(18 * DAY),
    opens: 0,
  },
];
