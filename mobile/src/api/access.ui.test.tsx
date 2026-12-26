// Server rendering needs no simulator or native module loader.
import { createElement, forwardRef, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaItem } from '@/api/schema';
import { RequireAction } from '@/flows/access';
import { ThemeProvider } from '@/theme';
import MediaScreen from '../../app/(app)/(videos)/media/[id]';
import { FileDetails } from '../media/files';
import { LINKED_FILE, MEDIA_COMMENTS, MEDIA_STORY } from '../media/media.fixtures';
import { ACCESS_FIXTURES } from './access.fixtures';
import { ApiError, call } from './client';
import { useLoad, useSend } from './hooks';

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
vi.mock('expo-file-system', () => ({ File: vi.fn(), Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));

vi.mock('react-native', () => ({
  View: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  Text: (props: object) => createElement('span', props),
  ScrollView: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  Pressable: forwardRef((props: object, ref) => createElement('div', { ...props, ref })),
  TextInput: (props: object) => createElement('input', props),
  Switch: (props: object) => createElement('input', { ...props, type: 'checkbox' }),
  ActivityIndicator: () => createElement('progress'),
  StyleSheet: { hairlineWidth: 0.5 },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  useColorScheme: () => 'dark',
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'media-1' }),
  useCanGoBack: () => false,
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn() },
}));
vi.mock('@/media', () => ({
  useShareLink: () => ({ share: vi.fn(), busy: false, error: null }),
  Clip: () => <video data-testid="clip" />,
}));
vi.mock('@/ui/event', () => ({
  Thread: ({ canWrite = true }: { canWrite?: boolean }) => (
    <span>{canWrite ? 'Say something' : 'Thread'}</span>
  ),
}));
vi.mock('./hooks', () => ({ useLoad: vi.fn(), useSend: vi.fn() }));
// The capability test needs the screen's composition, not Expo's installed native shells.
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const label = ({
    title,
    value,
    label: text,
    subtitle: detail,
  }: {
    title?: string;
    value?: string;
    label?: string;
    subtitle?: string;
  }) => (
    <div>
      {title}
      {value}
      {text}
      {detail}
    </div>
  );
  return {
    Page: box,
    Inset: box,
    Group: ({ children, title }: { children?: ReactNode; title?: string }) => (
      <section aria-label={title}>{children}</section>
    ),
    Missing: box,
    Refusal: box,
    Empty: box,
    Busy: ({ label: text }: { label: string }) => <span>{text}</span>,
    Button: label,
    ListRow: label,
    Field: label,
    Segments: () => null,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  };
});

const reading = (
  role: keyof typeof ACCESS_FIXTURES,
  path: string,
  story: MediaItem = MEDIA_STORY,
  allowed?: string[],
): unknown => ({
  error: null,
  loading: false,
  reload: vi.fn(),
  data:
    path === '/v1/users/allowed'
      ? { ...ACCESS_FIXTURES[role], allowed: allowed ?? ACCESS_FIXTURES[role].allowed }
      : path === '/v1/media/{id}/comments'
        ? { comments: MEDIA_COMMENTS }
        : story,
});

const show = (
  story: MediaItem = MEDIA_STORY,
  role: keyof typeof ACCESS_FIXTURES = 'viewer',
  allowed?: string[],
) => {
  vi.mocked(useLoad).mockImplementation(((path: string) =>
    reading(role, path, story, allowed)) as never);
  return renderToStaticMarkup(
    <ThemeProvider>
      <MediaScreen />
    </ThemeProvider>,
  );
};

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

  it('keeps media readable while hiding all viewer writes and downloads', () => {
    const markup = show();
    expect(markup).toContain('data-testid="clip"');
    expect(markup).not.toContain('Save name');
    expect(markup).not.toContain('Share a link');
    expect(markup).not.toContain('Delete');
    expect(markup).not.toContain('Say something');
    expect(markup).not.toContain('Save or share file');
    expect(markup).not.toContain('Save evidence package');
    expect(markup).not.toContain('Hold all files');
    expect(markup).not.toContain('Release all holds');
  });

  it('hides only media.delete for the operator fixture and keeps the 403 exact', () => {
    const denial = 'Your role does not allow media.delete.';
    vi.mocked(useSend).mockReturnValue({ busy: false, error: denial, send: vi.fn() });
    const markup = show(MEDIA_STORY, 'operator', [
      ...ACCESS_FIXTURES.operator.allowed,
      'media.download',
      'media.hold',
    ]);
    expect(markup).not.toContain('Delete');
    expect(markup).toContain('Save name');
    expect(markup).toContain('Share a link');
    expect(markup).toContain('Say something');
    expect(markup).toContain('Save or share file');
    expect(markup).toContain('Save evidence package');
    expect(markup).toContain('Hold all files');
    expect(markup).toContain(denial);
  });

  it('places the package section as a direct sibling of the facts and retention sections', () => {
    const markup = show(MEDIA_STORY, 'operator', ['media.download', 'media.hold']);
    const sections = markup.match(/<section[^>]*>.*?<\/section>/g) ?? [];
    const [facts, packageSection, holds] = sections;
    expect(facts).toContain('Recorded');
    expect(facts).not.toContain('Evidence package');
    expect(packageSection).toContain('Evidence package');
    expect(packageSection).toContain('Save evidence package');
    expect(holds).toContain('Retention');
  });

  it('allows sharing without granting file downloads', () => {
    const markup = show(MEDIA_STORY, 'operator', ['media.share']);
    expect(markup).toContain('Share a link');
    expect(markup).not.toContain('Save or share file');
    expect(markup).not.toContain('Save evidence package');
    expect(markup).toContain('Downloading requires media.download.');
  });

  it('shows every part, retention facts and the present unit and event destinations', () => {
    const markup = show();
    expect(markup).toContain('camera-1');
    expect(markup).toContain('camera-2');
    const details = renderToStaticMarkup(<FileDetails file={LINKED_FILE} canDownload={false} />);
    expect(details).toContain('video/mp4');
    expect(details).toContain('Recorded live');
    expect(markup).toContain('Retention expiry');
    expect(markup).toContain('Investigation');
    expect(markup).toContain('Van 1');
    expect(markup).toContain('Event');
    expect(useLoad).toHaveBeenCalledWith('/v1/media/{id}/comments', { params: { id: 'media-1' } });
  });

  it('ends the session on a 401 from the shared write path', async () => {
    sendWithSession = (await vi.importActual<typeof import('./hooks')>('./hooks')).useSend;
    renderToStaticMarkup(<SessionWriteProbe />);
    vi.mocked(call).mockRejectedValue(new ApiError(401, 'Not signed in'));
    const write = writes[0];
    expect(write).toBeDefined();
    expect(await write?.()).toBeNull();
    expect(lost).toHaveBeenCalledOnce();
  });
});
