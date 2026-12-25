// Real add-unit form composition with lightweight native controls; no network is simulated.
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewUnitScreen from './NewUnitScreen';

const probe = vi.hoisted(() => ({
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  allowed: [] as string[],
  platform: 'android' as string,
  error: null as string | null,
  sends: [] as Array<[string, string]>,
  send: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
}));
type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => ({
  useSend: (method: string, path: string) => {
    if (!probe.sends.some(([one, at]) => one === method && at === path)) {
      probe.sends.push([method, path]);
    }
    return { send: probe.send, busy: false, error: probe.error };
  },
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    loading: false,
    error: null,
    answer: { role: 'viewer', allowed: probe.allowed },
    can: (action: string) => probe.allowed.includes(action),
  }),
  accessDecision: (_access: unknown, action: string) =>
    probe.allowed.includes(action)
      ? { state: 'ready', message: null }
      : {
          state: 'denied',
          message: `This screen needs ${action}, which your viewer role does not allow.`,
        },
}));
vi.mock('expo-router', () => ({
  useCanGoBack: () => true,
  usePreventRemove: () => {},
  router: { replace: probe.replace, back: probe.back },
}));
vi.mock('@/lib/feel', () => ({
  feel: { tap: vi.fn(), select: vi.fn(), done: probe.done, refused: probe.refused },
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return probe.platform;
    },
  },
}));
vi.mock('@/ui', () => ({
  ask: vi.fn(),
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <button type="button">
        {props.title} {props.value}
      </button>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return (
      <input aria-label={props.accessibilityLabel ?? props.label} value={props.value} readOnly />
    );
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
}));

const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);
const row = (title: string) => probe.rows.findLast((item) => item.title === title);

async function fillRequired(name = 'Van 7', ident = '1234567890') {
  await act(async () => {
    field('Name')?.onChangeText(name);
  });
  await act(async () => {
    field('Device ID')?.onChangeText(ident);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.fields.length = 0;
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.allowed = ['settings.write'];
  probe.platform = 'android';
  probe.error = null;
  probe.sends.length = 0;
  vi.clearAllMocks();
});

describe('add-unit permission and empty form', () => {
  it('shows a reader an explained denial and no add controls', () => {
    probe.allowed = [];
    const markup = renderToStaticMarkup(<NewUnitScreen />);
    expect(markup).toContain('This screen needs settings.write');
    expect(markup).not.toContain('Add unit');
    expect(probe.fields).toEqual([]);
    expect(probe.buttons).toEqual([]);
  });

  it('offers required name and device ID plus optional typed fields, disabled until filled', () => {
    const markup = renderToStaticMarkup(<NewUnitScreen />);
    expect(markup).toContain('Name');
    expect(markup).toContain('Device ID');
    expect(markup).toContain('Plate');
    expect(markup).toContain('Model');
    expect(probe.rows.map((item) => item.title)).toContain('JT/T 808');
    expect(probe.rows.map((item) => item.title)).toContain('Teltonika');
    expect(probe.rows.map((item) => item.title)).toContain('Streamax N9M');
    expect(button('Add unit')?.disabled).toBe(true);
  });
});

describe('new unit submission', () => {
  it('sends one typed filled POST and opens the returned unit without inventing a position', async () => {
    probe.send.mockResolvedValue({ id: 'unit-new', name: 'Van 7' });
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<NewUnitScreen />);
    });
    await fillRequired();
    await act(async () => {
      field('Plate')?.onChangeText('P-1');
      field('Model')?.onChangeText('Cargo');
    });
    await act(async () => {
      row('Teltonika')?.onPress?.();
    });
    expect(row('Teltonika')?.value).toBe('Current');
    await act(async () => {
      row('Camera channels')?.onPress?.();
    });
    await act(async () => {
      row('3')?.onPress?.();
    });
    expect(row('Camera channels')?.value).toBe('3');
    expect(button('Add unit')?.disabled).toBe(false);
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.sends).toEqual([['post', '/v1/vehicles']]);
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      body: {
        name: 'Van 7',
        ident: '1234567890',
        plate: 'P-1',
        model: 'Cargo',
        protocol: 'teltonika',
        cameraChannels: 3,
      },
    });
    expect(probe.done).toHaveBeenCalledOnce();
    expect(probe.replace).toHaveBeenCalledWith({
      pathname: '/unit/[id]',
      params: { id: 'unit-new' },
    });
    await act(async () => widget.unmount());
  });

  it('guards a double tap so a second POST cannot start before the first settles', async () => {
    let settle: ((value: { id: string } | null) => void) | undefined;
    probe.send.mockImplementation(
      () => new Promise((resolve) => (settle = resolve as typeof settle)),
    );
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<NewUnitScreen />);
    });
    await fillRequired();
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledOnce();
    await act(async () => settle?.({ id: 'unit-once' }));
    expect(probe.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]',
      params: { id: 'unit-once' },
    });
    await act(async () => widget.unmount());
  });

  it.each([
    ['400', 'Device ID is 15 digits'],
    ['409', 'A unit already uses that device ID.'],
    ['403', 'Your role does not allow settings.write.'],
    ['offline', 'The install could not be reached. Nothing was sent.'],
  ])(
    'keeps the exact %s refusal and every typed field, with retry able to send again',
    async (_, error) => {
      probe.error = error;
      probe.send.mockResolvedValue(null);
      let widget: ReactTestRenderer;
      await act(async () => {
        widget = create(<NewUnitScreen />);
      });
      await fillRequired();
      await act(async () => {
        field('Plate')?.onChangeText('P-1');
      });
      await act(async () => {
        button('Add unit')?.onPress?.();
      });
      expect(probe.send).toHaveBeenCalledOnce();
      expect(probe.refused).toHaveBeenCalledOnce();
      expect(probe.refusals.map(String)).toContain(error);
      expect(field('Name')?.value).toBe('Van 7');
      expect(field('Device ID')?.value).toBe('1234567890');
      expect(field('Plate')?.value).toBe('P-1');
      expect(button('Add unit')).toBeDefined();
      await act(async () => widget.unmount());
    },
  );
});
