// Server rendering needs no simulator or native module loader.
import { createElement, forwardRef, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequireAction } from '@/flows/access';
import { ThemeProvider } from '@/theme';
import MediaScreen from '../../app/(app)/(videos)/media/[id]';
import { ACCESS_FIXTURES } from './access.fixtures';
import { ApiError, call } from './client';
import { useLoad, useSend } from './hooks';
import type { Answer } from './schema';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
const lost = vi.hoisted(() => vi.fn());
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  call: vi.fn(),
}));
vi.mock('./session', () => ({ useSession: () => ({ base: 'https://fleet.example.com', lost }) }));
vi.mock('expo-haptics', () => ({
  selectionAsync: vi.fn(),
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

vi.mock('react-native', () => ({
  View: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  Text: (props: object) => createElement('span', props),
  ScrollView: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  Pressable: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  TextInput: (props: object) => createElement('input', props),
  ActivityIndicator: () => createElement('progress'),
  StyleSheet: { hairlineWidth: 0.5 },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  useColorScheme: () => 'dark',
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'media-1' }),
  useCanGoBack: () => false,
  router: { back: vi.fn(), replace: vi.fn() },
}));
vi.mock('@/media', () => ({
  useShareLink: () => ({ share: vi.fn(), busy: false, error: null }),
  Clip: () => <video data-testid="clip" />,
}));
vi.mock('./hooks', () => ({ useLoad: vi.fn(), useSend: vi.fn() }));
// The capability test needs the screen's composition, not Expo's installed native shells.
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const label = ({
    title,
    value,
    label: text,
  }: {
    title?: string;
    value?: string;
    label?: string;
  }) => (
    <div>
      {title}
      {value}
      {text}
    </div>
  );
  return {
    Page: box,
    Inset: box,
    Group: box,
    Missing: box,
    Refusal: box,
    Empty: box,
    Busy: ({ label }: { label: string }) => <span>{label}</span>,
    Button: label,
    ListRow: label,
    Field: label,
    Segments: () => null,
  };
});

const media = {
  id: 'media-1',
  ident: 'camera-1',
  vehicleId: null,
  vehicleName: null,
  eventId: null,
  recordingId: null,
  kind: 'clip',
  source: 'event',
  channel: null,
  startedAt: '2026-01-01T00:00:00Z',
  durationMs: 1000,
  sizeBytes: 128,
  status: 'ready',
  contentType: 'video/mp4',
  fileName: 'one.mp4',
  expiresAt: null,
  heldUntil: null,
  heldReason: null,
  heldByName: null,
  heldAt: null,
  title: 'Depot',
  shared: false,
  story: { kind: 'file', id: 'file-1', by: null, at: null },
  eventType: null,
} satisfies Answer<'/v1/media/{id}'>;

const reading = (role: keyof typeof ACCESS_FIXTURES, path: string): unknown => ({
  error: null,
  loading: false,
  reload: vi.fn(),
  data: path === '/v1/users/allowed' ? ACCESS_FIXTURES[role] : media,
});

beforeEach(() => {
  vi.mocked(useLoad).mockImplementation(((path: string) => reading('viewer', path)) as never);
  vi.mocked(useSend).mockReturnValue({ busy: false, error: null, send: vi.fn() });
});

const writes: Array<() => Promise<unknown>> = [];
let sendWithSession: typeof import('./hooks').useSend;
const SessionWriteProbe = () => {
  const write = sendWithSession('post', '/v1/events/{id}/review');
  writes.push(() => write.send({ params: { id: 'event-1' }, body: { status: 'new' } }));
  return null;
};

describe('capability-gated screens', () => {
  it('explains a direct-link refusal without mounting the guarded write form', () => {
    const markup = renderToStaticMarkup(
      <ThemeProvider>
        <RequireAction action="settings.write">
          {createElement('span', null, 'Write unit')}
        </RequireAction>
      </ThemeProvider>,
    );
    expect(markup).toContain('This screen needs settings.write');
    expect(markup).not.toContain('Write unit');
    expect(vi.mocked(useLoad).mock.calls.every(([path]) => path === '/v1/users/allowed')).toBe(
      true,
    );
  });

  it('leaves media readable but hides rename, share and delete for a viewer', () => {
    const markup = renderToStaticMarkup(
      <ThemeProvider>
        <MediaScreen />
      </ThemeProvider>,
    );
    expect(markup).toContain('data-testid="clip"');
    expect(markup).not.toContain('Save name');
    expect(markup).not.toContain('Share a link');
    expect(markup).not.toContain('Delete');
  });

  it('hides only media.delete for the operator fixture and keeps the 403 exact', () => {
    const denial = 'Your role does not allow media.delete.';
    vi.mocked(useLoad).mockImplementation(((path: string) => reading('operator', path)) as never);
    vi.mocked(useSend).mockReturnValue({ busy: false, error: denial, send: vi.fn() });
    const markup = renderToStaticMarkup(
      <ThemeProvider>
        <MediaScreen />
      </ThemeProvider>,
    );
    expect(markup).not.toContain('Delete');
    expect(markup).toContain('Save name');
    expect(markup).toContain('Share a link');
    expect(markup).toContain(denial);
  });

  it('ends the session on a 401 from the shared write path', async () => {
    sendWithSession = (await vi.importActual<typeof import('./hooks')>('./hooks')).useSend;
    renderToStaticMarkup(<SessionWriteProbe />);
    vi.mocked(call).mockRejectedValue(new ApiError(401, 'Not signed in'));
    expect(await writes[0]?.()).toBeNull();
    expect(lost).toHaveBeenCalledOnce();
  });
});
