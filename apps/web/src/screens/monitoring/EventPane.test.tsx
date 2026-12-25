import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { EventDetails, Me } from '@/api';

const answer = vi.hoisted(() => ({ event: null as unknown }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path?.startsWith('/events/') ? answer.event : null,
    error: null,
    reload: () => {},
  }),
}));
vi.mock('@/components/domain/event', async (original) => ({
  ...(await original<typeof import('@/components/domain/event')>()),
  EventBody: ({ sections }: { sections: { key: string }[] }) => sections.map((s) => s.key).join(),
}));

import { events } from '@/mock/fixtures';
import { EventPane } from './EventPane';

const pane = (camera: boolean, media: EventDetails['media']) => {
  const [row] = events;
  answer.event = { ...row, media, thread: [], trip: null };
  return renderToStaticMarkup(
    <MemoryRouter>
      <EventPane
        id="e1"
        me={{ role: 'viewer', name: 'Ada' } as Me}
        narrow
        camera={camera}
        onClose={() => {}}
      />
    </MemoryRouter>,
  );
};

it('has no video part for a unit without a camera, unless the event kept footage', () => {
  const photo = { id: 'm1', kind: 'photo', status: 'ready', channel: 1 } as never;
  expect(pane(true, [])).toContain('video,sensors,activity');
  expect(pane(false, [])).toContain('>sensors,activity<');
  expect(pane(false, [photo])).toContain('video,sensors,activity');
});
