import type { Layout, SdRequest } from '@/api';
import {
  back,
  comments,
  DAY,
  events,
  layouts,
  me,
  media,
  sdRequests,
  shares,
  units,
} from '../fixtures';
import { page, seriesFor, unitsOf } from '../query';
import type { Body } from './index.js';
import { settings } from './settings.js';

/** Comments on stories that are no event, by the file they were made on. */
const storyThreads: Record<
  string,
  { id: string; authorId: string; authorName: string; body: string; at: string }[]
> = {};

export function handleMedia(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'media') {
    if (one === 'held') {
      const kept = media.filter((m) => m.heldUntil !== null);
      return { held: kept.length, sizeBytes: kept.reduce((sum, m) => sum + m.sizeBytes, 0) };
    }
    if (one === 'hold' || one === 'release') {
      const ids = (body.ids as string[]) ?? [];
      const held = one === 'hold';
      let touched = 0;
      for (const m of media.filter((row) => ids.includes(row.id))) {
        m.heldUntil = held ? back(-Number(body.days ?? 365) * DAY) : null;
        m.heldReason = held ? String(body.reason ?? '') : null;
        m.heldByName = held ? me.name : null;
        m.heldAt = held ? new Date().toISOString() : null;
        touched += 1;
      }
      return held ? { held: touched } : { released: touched };
    }
    if (one === 'shares' && two) return {};
    if (one === 'shares') {
      const active = shares.filter((l) => !l.revokedAt && Date.parse(l.expiresAt) > Date.now());
      return { ...page(shares, query, 'links', 100), active: active.length };
    }
    if (two === 'share') {
      const days = Number(body.days ?? settings.sharing.defaultExpiryDays);
      return {
        id: `s${shares.length + 1}`,
        token: 'demo42',
        password: 'brisk-otter-914',
        url: `${location.origin}/share/demo42`,
        expiresAt: typeof body.until === 'string' ? body.until : back(-days * DAY),
      };
    }
    if (two === 'comments') {
      const key = one ?? '';
      storyThreads[key] = storyThreads[key] ?? [];
      const list = storyThreads[key];
      if (method === 'POST') {
        const made = {
          id: `sc${Date.now()}`,
          authorId: me.id,
          authorName: me.name,
          body: String(body.body ?? ''),
          at: new Date().toISOString(),
        };
        list.push(made);
        return made;
      }
      return { comments: list };
    }
    if (two === 'event' && method === 'POST') {
      const m = media.find((row) => row.id === one);
      if (!m) return {};
      m.eventId = m.eventId ?? `e-${m.id}`;
      m.eventType = m.eventType ?? 'footage';
      return { eventId: m.eventId };
    }
    if (one && method === 'PATCH') {
      const m = media.find((row) => row.id === one);
      if (!m) return {};
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
      m.title = title;
      for (const p of m.parts ?? []) p.title = title;
      return { title };
    }
    if (one && method === 'DELETE') {
      const at = media.findIndex((m) => m.id === one);
      if (at >= 0) media.splice(at, 1);
      return { deleted: 1 };
    }
    if (one) return media.find((m) => m.id === one);
    const many = unitsOf(query);
    const kept = media.filter((m) => {
      if (query.get('unit') && m.vehicleId !== query.get('unit')) return false;
      if (many && !many.includes(m.vehicleId ?? '')) return false;
      if (query.get('from') && m.startedAt < (query.get('from') ?? '')) return false;
      if (query.get('to') && m.startedAt > (query.get('to') ?? '')) return false;
      if (query.get('source') && m.source !== query.get('source')) return false;
      if (query.get('kind') && m.kind !== query.get('kind')) return false;
      const q = query.get('q')?.toLowerCase();
      if (q && !m.title?.toLowerCase().includes(q)) return false;
      return true;
    });
    return page(kept, query, 'media');
  }

  if (root === 'share' && two === 'open') {
    const lead = media.find((m) => (m.parts?.length ?? 0) > 1) ?? media[0]!;
    const files = (lead.parts ?? [lead]).map((p) => ({
      media: p,
      fileUrl: `/v1/media/${p.id}/file`,
    }));
    const unit = units.find((u) => u.id === lead.vehicleId) ?? units[0]!;
    const from = new Date(Date.parse(lead.startedAt) - 60_000).toISOString();
    const to = new Date(Date.parse(lead.startedAt) + lead.durationMs + 60_000).toISOString();
    return {
      media: files[0]!.media,
      fileUrl: files[0]!.fileUrl,
      files,
      map: true,
      sensors: true,
      series: seriesFor(unit, from, to),
      expiresAt: back(-5 * DAY),
    };
  }

  if (root === 'live') {
    if (one === 'layouts' && method === 'POST') {
      const made: Layout = {
        id: `l${layouts.length + 1}`,
        name: String(body.name ?? 'Layout'),
        tiles: (body.tiles as Layout['tiles']) ?? [],
        updatedAt: new Date().toISOString(),
      };
      layouts.push(made);
      return made;
    }
    if (one === 'layouts') return { layouts };
    if (two === 'record') return { recording: body.stop !== true };
    if (two === 'recordings' && !seg[3]) return { id: `rec-${Date.now()}` };
    if (two === 'recordings' && seg[4] === 'discard') return { removed: 0 };
    if (two === 'recordings' && seg[4] === 'stop') return {};
    if (two === 'recordings' && seg[4] === 'event') {
      const u = units.find((x) => x.id === one);
      const first = events[0];
      if (!u || !first) return undefined;
      const made = {
        ...first,
        event: {
          ...first.event,
          id: `e${events.length + 1}`,
          key: `live:${events.length + 1}`,
          ident: u.ident,
          vehicleId: u.id,
          type: 'live_recording',
          severity: 0,
          occurredAt: new Date().toISOString(),
          receivedAt: new Date().toISOString(),
          reviewStatus: 'new' as const,
          reviewAt: null,
          assigneeId: null,
          outcome: null,
          comments: 0,
          source: 'live',
          detail: { endedAt: new Date().toISOString() },
        },
        vehicleName: u.name,
        vehiclePlate: u.plate,
        clipId: null,
        clipIds: [],
      };
      events.unshift(made);
      return made.event;
    }
    return {};
  }

  if (root === 'sd' && one === 'requests') {
    if (method === 'POST' && !two) {
      const made: SdRequest = {
        id: `r${sdRequests.length + 1}`,
        vehicleId: String(body.vehicleId),
        vehicleName: units.find((u) => u.id === body.vehicleId)?.name ?? 'Unit',
        channels: (body.channels as number[]) ?? [1],
        from: String(body.from),
        to: String(body.to),
        mode: (body.mode as SdRequest['mode']) ?? 'now',
        quality: body.quality === 'hd' ? 'hd' : 'sd',
        status: 'queued',
        attempts: 0,
        dueAt: null,
        progress: 0,
        sizeBytes: 0,
        mediaIds: [],
        error: null,
        askedBy: me.name,
        askedAt: new Date().toISOString(),
        sentAt: null,
        eventId: body.card
          ? footageCard(String(body.vehicleId), body.card as { at: string; note?: string })
          : null,
      };
      sdRequests.unshift(made);
      return made;
    }
    const many = unitsOf(query);
    const asked = sdRequests.filter((r) => !many || many.includes(r.vehicleId));
    return page(asked, query, 'requests', 100);
  }

  return undefined;
}

/** The card a footage pull is asked from, on the board at the moment, its note the first comment. */
function footageCard(vehicleId: string, card: { at: string; note?: string }): string | null {
  const u = units.find((x) => x.id === vehicleId);
  const first = events[0];
  if (!u || !first) return null;
  const id = `e${events.length + 1}`;
  const now = new Date().toISOString();
  events.unshift({
    ...first,
    event: {
      ...first.event,
      id,
      ident: u.ident,
      vehicleId: u.id,
      type: 'footage_request',
      severity: 0,
      occurredAt: card.at,
      receivedAt: now,
      reviewStatus: 'new',
      reviewAt: null,
      assigneeId: null,
      outcome: null,
      comments: card.note ? 1 : 0,
      source: 'sd',
      detail: { by: me.name },
    },
    vehicleName: u.name,
    vehiclePlate: u.plate,
    clipId: null,
    clipIds: [],
  });
  if (card.note)
    comments.push({
      id: `c${comments.length + 1}`,
      eventId: id,
      authorId: me.id,
      authorName: me.name,
      kind: 'comment',
      body: card.note,
      at: now,
    });
  return id;
}
