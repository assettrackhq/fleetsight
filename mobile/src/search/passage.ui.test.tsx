// The real Find hooks record request and return state at the network/navigation boundary.
import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import { DEFAULT_DRAFT, makeQuestion, passageQuery } from './passage';
import { restorePassage, usePassage } from './passageState';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
const probe = vi.hoisted(() => ({
  log: [] as Record<string, string>[],
  keys: new Set<string>(),
  answers: new Map<
    string,
    { passes: { vehicleId: string; at: string; metres: number; position: { speed: number } }[] }
  >(),
  errors: new Map<string, { error: string; cause: Error }>(),
  params: {} as { state?: string },
  zone: 'Europe/Berlin',
  reset() {
    this.log = [];
    this.keys = new Set();
    this.answers = new Map();
    this.errors = new Map();
    this.params = {};
    this.zone = 'Europe/Berlin';
  },
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => probe.params,
  router: {
    setParams: (next: { state?: string }) => {
      probe.params = { ...probe.params, ...next };
    },
  },
}));
vi.mock('@/api/session', () => ({ useSession: () => ({ readerTimezone: probe.zone }) }));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string, options?: { query?: Record<string, string>; skip?: boolean }) => {
    const empty = {
      data: null,
      error: null,
      cause: null,
      loading: false,
      pending: false,
      reload: vi.fn(),
    };
    if (options?.query === undefined) return empty;
    const input = { path, query: options?.query };
    const key = JSON.stringify(input);
    if (!probe.keys.has(key)) {
      probe.keys.add(key);
      if (input.path === '/v1/passes') probe.log.push(input.query ?? {});
    }
    if (input.path === '/v1/vehicles') return { ...empty, data: { vehicles: [fixtureUnit(1)] } };
    const answer = probe.answers.get(key);
    return answer
      ? { ...empty, data: answer }
      : { ...empty, ...(probe.errors.get(key) ?? { pending: true }) };
  },
}));

let mounted: ReactTestRenderer | undefined;
let find: ReturnType<typeof usePassage>;
function Harness() {
  find = usePassage(probe.params);
  return null;
}
async function open() {
  await act(async () => {
    mounted = create(<Harness />);
  });
}
async function close() {
  await act(async () => {
    mounted?.unmount();
  });
  mounted = undefined;
}
beforeEach(() => {
  probe.reset();
});
afterEach(close);
async function coordinateQuestion() {
  await act(async () => {
    find.choosePlace(false);
    find.edit('coordinates', '36.72016, -4.42034');
    find.edit('day', '2026-01-01');
  });
}
const key = JSON.stringify({
  path: '/v1/passes',
  query: {
    lat: '36.72016',
    lon: '-4.42034',
    radiusM: '500',
    from: '2026-01-01T05:30:00.000Z',
    to: '2026-01-01T06:30:00.000Z',
  },
});
const pass = {
  vehicleId: 'fixture-1',
  at: '2026-01-01T06:45:00Z',
  metres: 42,
  position: { speed: 13 },
};

describe('Find interaction state', () => {
  it('submits once, keeps the held answer while the next draft changes, and restores without searching again', async () => {
    await open();
    await coordinateQuestion();
    probe.answers.set(key, { passes: [pass] });
    await act(async () => {
      find.submit();
    });
    expect(find.question).toEqual({
      lat: 36.72016,
      lon: -4.42034,
      radiusM: 500,
      from: '2026-01-01T05:30:00.000Z',
      to: '2026-01-01T06:30:00.000Z',
      units: undefined,
    });
    expect(find.current?.passes).toEqual([pass]);
    expect(probe.log).toHaveLength(1);
    const previousQuestion = find.question;
    expect(find.current?.passes).toEqual([pass]);
    await act(async () => {
      find.edit('radius', '1000');
    });
    await act(async () => {
      find.edit('before', 60);
      find.edit('hour', '24');
    });
    await act(async () => {
      find.toggle('fixture-1');
    });
    expect(probe.log).toHaveLength(1);
    expect(find.question).toBe(previousQuestion);
    expect(find.current?.passes).toEqual([pass]);
    await act(async () => {
      find.onScroll({ nativeEvent: { contentOffset: { y: 340 } } } as never);
      find.rememberScroll();
    });
    await close();
    await open();
    expect(find.current?.passes).toEqual([pass]);
    expect(find.scroll).toBe(340);
    expect(find.draft.radius).toBe('1000');
    expect(find.draft.before).toBe(60);
    expect(find.draft.hour).toBe('24');
    expect(find.selected).toEqual(['fixture-1']);
    expect(find.question).toEqual(previousQuestion);
    expect(probe.log).toHaveLength(1);
    await act(async () => {
      find.submit();
    });
    expect(find.validation).toBe('Choose a whole local hour from 0 to 23.');
    expect(find.question).toEqual(previousQuestion);
    expect(find.current?.passes).toEqual([pass]);
    expect(probe.log).toHaveLength(1);
  });

  it('restores a default-day submitted answer and its scroll from the route', async () => {
    await open();
    await act(async () => {
      find.choosePlace(false);
      find.edit('coordinates', '36.72016, -4.42034');
    });
    const question = makeQuestion(find.draft, find.place, find.selected, 'Europe/Berlin');
    expect(question).not.toBeNull();
    expect(typeof question).not.toBe('string');
    if (question === null || typeof question === 'string') return;
    probe.answers.set(JSON.stringify(passageQuery(question)), { passes: [pass] });
    await act(async () => {
      find.submit();
    });
    expect(find.current?.passes).toEqual([pass]);
    await act(async () => {
      find.onScroll({ nativeEvent: { contentOffset: { y: 275 } } } as never);
      find.rememberScroll();
    });
    expect(JSON.parse(probe.params.state ?? '{}').draft.day).toBe('');
    expect(probe.log).toHaveLength(1);
    await close();
    await open();
    expect(find.draft).toEqual({ ...DEFAULT_DRAFT, coordinates: '36.72016, -4.42034' });
    expect(find.current?.passes).toEqual([pass]);
    expect(find.scroll).toBe(275);
    expect(probe.log).toHaveLength(1);
  });

  it('restores an unanswered non-UTC question and resumes its exact window', async () => {
    probe.zone = 'America/New_York';
    probe.params.state = JSON.stringify({
      draft: { ...DEFAULT_DRAFT, coordinates: '1, 2', day: '2026-01-01', hour: '7' },
      place: { isTown: false, lat: 1, lon: 2 },
      selected: [],
      question: {
        lat: 1,
        lon: 2,
        radiusM: 500,
        from: '2026-01-01T11:30:00.000Z',
        to: '2026-01-01T12:30:00.000Z',
      },
      answer: null,
      scroll: 123,
    });
    await open();
    expect(find.question).toMatchObject({
      from: '2026-01-01T11:30:00.000Z',
      to: '2026-01-01T12:30:00.000Z',
    });
    expect(find.scroll).toBe(123);
    expect(find.draft.hour).toBe('7');
    expect(probe.log).toHaveLength(1);
    expect(probe.log[0]).toEqual({
      lat: '1',
      lon: '2',
      radiusM: '500',
      from: '2026-01-01T11:30:00.000Z',
      to: '2026-01-01T12:30:00.000Z',
    });
  });

  it.each(['edit', 'choice', 'map'])(
    'releases a town lookup when the reader changes the place by %s',
    async (change) => {
      let respond: ((value: Response) => void) | undefined;
      const lookup = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Promise((resolve) => {
          respond = resolve;
        });
      });
      await open();
      await act(async () => {
        find.edit('place', 'Málaga');
      });
      await act(async () => {
        void find.locateTown();
      });
      expect(find.townBusy).toBe(true);
      await act(async () => {
        if (change === 'edit') find.edit('place', 'Bidar');
        if (change === 'choice') find.choosePlace(false);
        if (change === 'map') find.setPlace({ isTown: false, lat: 1, lon: 2 });
      });
      expect(find.townBusy).toBe(false);
      expect(find.canSubmit).toBe(true);
      await act(async () => {
        respond?.(new Response(JSON.stringify([{ lat: '36', lon: '-4' }]), { status: 200 }));
      });
      expect(find.place.lat).toBe(change === 'map' ? 1 : null);
      lookup.mockRestore();
    },
  );

  it.each(['0', '7', '23'])('restores the valid hour draft %s', (hour) => {
    const draft = { ...DEFAULT_DRAFT, hour, coordinates: '1, 2' };
    const place = { isTown: false, lat: 1, lon: 2 };
    expect(
      restorePassage(
        JSON.stringify({
          draft,
          place,
          selected: [],
          question: null,
          answer: null,
          scroll: 0,
        }),
      )?.question,
    ).toBeNull();
  });

  it('keeps unfinished text with a held answer and its scroll', () => {
    const question = makeQuestion(
      { ...DEFAULT_DRAFT, coordinates: '1, 2', day: '2026-01-01' },
      { isTown: false, lat: 1, lon: 2 },
      [],
      'Europe/Berlin',
    );
    if (typeof question === 'string') throw new Error(question);
    const answer = { key: JSON.stringify(question), passes: { passes: [pass] } };
    const restored = restorePassage(
      JSON.stringify({
        draft: { ...DEFAULT_DRAFT, coordinates: '1, 2', day: '2026-1', hour: '' },
        place: { isTown: false, lat: 1, lon: 2 },
        selected: [],
        question,
        answer,
        scroll: 190,
      }),
    );
    expect(restored?.draft).toMatchObject({ day: '2026-1', hour: '' });
    expect(restored?.answer).toEqual(answer);
    expect(restored?.scroll).toBe(190);
  });

  it.each(['-1', '1.5', '07.0', 'abc'])('refuses the invalid hour draft %s', (hour) => {
    expect(restorePassage(JSON.stringify({ draft: { ...DEFAULT_DRAFT, hour } }))).toBeNull();
  });

  it('cancels a held question, clears its results and does not fail the next question', async () => {
    await open();
    await coordinateQuestion();
    probe.answers.set(key, { passes: [] });
    await act(async () => {
      find.submit();
    });
    expect(find.current?.passes).toEqual([]);
    let respond: ((value: Response) => void) | undefined;
    const lookup = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Promise((resolve) => {
        respond = resolve;
      });
    });
    await act(async () => {
      find.edit('place', 'Málaga');
    });
    await act(async () => {
      void find.locateTown();
    });
    expect(find.townBusy).toBe(true);
    await act(async () => {
      find.editQuestion();
    });
    expect(find.cancelled).toBe(true);
    expect(find.townBusy).toBe(false);
    expect(find.canSubmit).toBe(true);
    await act(async () => {
      respond?.(new Response(JSON.stringify([{ lat: '36', lon: '-4' }]), { status: 200 }));
    });
    expect(find.place.lat).toBe(null);
    expect(find.townError).toBeNull();
    lookup.mockRestore();
    expect(find.question).toBeNull();
    expect(find.current).toBeNull();
    await act(async () => {
      find.choosePlace(false);
      find.edit('day', '2026-01-02');
    });
    await act(async () => {
      find.submit();
    });
    expect(find.cancelled).toBe(false);
    expect(probe.log).toHaveLength(2);
  });

  it('separates local invalid entry and server failures and excludes coordinates from logging', async () => {
    const logging = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const diagnostics = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open();
    await coordinateQuestion();
    await act(async () => {
      find.edit('hour', '');
    });
    await act(async () => {
      find.submit();
    });
    expect(find.validation).toContain('local hour');
    expect(probe.log).toHaveLength(0);
    probe.errors.set(key, {
      error: 'Position',
      cause: Object.assign(new Error('Invalid'), { status: 400 }),
    });
    await act(async () => {
      find.edit('hour', '07');
    });
    await act(async () => {
      find.submit();
    });
    expect(find.read.error).toBe('Position');
    expect(find.current).toBeNull();
    for (const record of [logging, diagnostics]) {
      expect(JSON.stringify(record.mock.calls)).not.toContain('36.72016');
      record.mockRestore();
    }
  });

  it('uses town only after an explicit lookup and leaves coordinate entry available on refusal', async () => {
    const lookup = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('[]', { status: 200 }));
    await open();
    await act(async () => {
      find.edit('place', 'Málaga');
    });
    await act(async () => {
      await find.locateTown();
    });
    expect(find.townError).toContain('could not be found');
    expect(find.place.isTown).toBe(true);
    await coordinateQuestion();
    probe.answers.set(key, { passes: [] });
    await act(async () => {
      find.submit();
    });
    expect(probe.log).toHaveLength(1);
    expect(lookup).toHaveBeenCalledTimes(1);
    lookup.mockRestore();
  });

  it('invalidates a resolved town when its label changes until the reader resolves the new name', async () => {
    const lookup = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify([{ lat: '17.8136', lon: '79' }]), { status: 200 }),
      );
    await open();
    await act(async () => {
      find.edit('place', 'Kasih');
    });
    await act(async () => {
      await find.locateTown();
    });
    expect(find.place.lat).toBe(17.8136);
    await act(async () => {
      find.edit('place', 'Bidar');
    });
    expect(find.place).toEqual({ isTown: true, lat: null, lon: null });
    await act(async () => {
      find.submit();
    });
    expect(find.place).toEqual({ isTown: true, lat: null, lon: null });
    expect(find.canSubmit).toBe(true);
    expect(find.current).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
    let resolveTown: ((response: Response) => void) | undefined;
    lookup.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTown = resolve;
        }),
    );
    let waiting: Promise<void> | undefined;
    await act(async () => {
      waiting = find.locateTown();
      await Promise.resolve();
    });
    expect(find.townBusy).toBe(true);
    expect(find.canSubmit).toBe(false);
    expect(find.place).toEqual({ isTown: true, lat: null, lon: null });
    await act(async () => {
      resolveTown?.(new Response(JSON.stringify([{ lat: '17.8136', lon: '79' }]), { status: 200 }));
      await waiting;
    });
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(String(lookup.mock.calls[1]?.[0])).toContain('q=Bidar');
    await act(async () => {
      find.edit('day', '2026-01-01');
    });
    await act(async () => {
      find.submit();
    });
    expect(find.validation).toBeNull();
    expect(find.question).toMatchObject({ lat: 17.8136, lon: 79 });
    expect(probe.log.at(-1)).toMatchObject({ lat: '17.8136', lon: '79' });
    lookup.mockRestore();
  });

  it('resolves a town without a map tap only when the reader acts', async () => {
    const lookup = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify([{ lat: '36.72016', lon: '-4.42034' }]), { status: 200 }),
      );
    await open();
    await act(async () => {
      find.edit('place', 'Málaga');
    });
    expect(lookup).not.toHaveBeenCalled();
    await act(async () => {
      await find.locateTown();
    });
    expect(find.place).toEqual({ isTown: true, lat: 36.72016, lon: -4.42034 });
    await act(async () => {
      find.edit('day', '2026-01-01');
    });
    probe.answers.set(key, { passes: [] });
    await act(async () => {
      find.submit();
    });
    expect(probe.log).toHaveLength(1);
    lookup.mockRestore();
  });

  it.each([undefined, '', '{}', '{"draft":null}', '{"draft":{"place":"injection"}}'])(
    'refuses incomplete restored route state',
    (state) => {
      expect(restorePassage(state)).toBeNull();
    },
  );
});
