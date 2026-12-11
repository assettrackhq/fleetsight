// The demo's still off a camera's card: a dashcam-like picture drawn as SVG, kept in the library
// as the server keeps every still it fetches.

import { media, units } from './fixtures';

const SECOND_MS = 1000;

/** What the frame route answers for `?channel=&at=`; a little late, as a camera is. */
export async function demoFrame(vehicleId: string, query: URLSearchParams): Promise<Response> {
  const at = new Date(query.get('at') ?? '');
  if (Number.isNaN(at.getTime())) return new Response('{"error":"a moment: at"}', { status: 400 });
  await new Promise((done) => setTimeout(done, SECOND_MS));
  // The road's centre line moves with the second, so two stills read as two moments.
  const dash = (at.getUTCSeconds() % 4) * 12;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a9cc6"/><stop offset="1" stop-color="#d7e3ef"/></linearGradient></defs>
<rect width="640" height="190" fill="url(#s)"/><rect y="190" width="640" height="170" fill="#4b5560"/>
<path d="M250 190 L-120 360 L760 360 L390 190Z" fill="#3a424b"/>
<path d="M320 190 L320 360" stroke="#f2f2f2" stroke-width="6" stroke-dasharray="24 24" stroke-dashoffset="${dash}"/>
<rect x="470" y="120" width="90" height="70" fill="#5d6b78"/><rect x="60" y="100" width="120" height="90" fill="#68727d"/>
</svg>`;
  keep(vehicleId, Number(query.get('channel') ?? 1), at);
  return new Response(svg, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
}

function keep(vehicleId: string, channel: number, at: Date) {
  const unit = units.find((u) => u.id === vehicleId);
  const startedAt = new Date(Math.floor(at.getTime() / SECOND_MS) * SECOND_MS).toISOString();
  if (
    !unit ||
    media.some(
      (m) =>
        m.vehicleId === vehicleId &&
        m.kind === 'photo' &&
        m.channel === channel &&
        m.startedAt === startedAt,
    )
  )
    return;
  const row = {
    id: `still-${vehicleId}-${channel}-${at.getTime()}`,
    ident: unit.ident,
    vehicleId,
    vehicleName: unit.name,
    eventId: null,
    recordingId: null,
    kind: 'photo' as const,
    source: 'sd' as const,
    channel,
    startedAt,
    durationMs: 0,
    sizeBytes: 60_000,
    status: 'ready' as const,
    contentType: 'image/jpeg',
    fileName: `${unit.name}-ch${channel}.jpg`,
    expiresAt: null,
    heldUntil: null,
    heldReason: null,
    heldByName: null,
    heldAt: null,
    title: null,
    shared: false,
  };
  media.unshift({
    ...row,
    parts: [row],
    story: { kind: 'file', id: row.id, by: null, at: null },
    eventType: null,
  });
}
