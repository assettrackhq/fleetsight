import type { Message, Sensors, Unit } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setMeasurement, setThousands } from '@/format';

const load = vi.hoisted(() => ({
  data: null as { messages: Message[]; more: boolean } | null,
  error: null as string | null,
  sensors: null as Sensors | null,
}));

vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useLoad: (path: string) =>
    path.endsWith('/sensors')
      ? { data: load.sensors, error: null, loading: false, reload: () => {} }
      : { data: load.data, error: load.error, loading: false, reload: () => {} },
}));

import { delay, MessageDetails } from './MessageDetails';

const timed = (timestamp: string, receivedAt: string | null): Message =>
  ({ timestamp, receivedAt }) as Message;

const message: Message = {
  timestamp: '2026-01-01T00:00:00.000Z',
  receivedAt: '2026-01-01T00:00:02.000Z',
  kind: null,
  position: {
    latitude: 1,
    longitude: 2,
    altitude: 3,
    speed: 4,
    direction: 5,
    satellites: null,
  },
  alarms: ['sos'],
  params: { 'position.valid': true, 'teltonika.239': 0, 'teltonika.21': 5 },
  sensors: { ignition: 0, signal: 5 },
};

const unit = { id: 'u1', protocol: 'teltonika' } as Unit;
const at = '2026-01-01T00:00:00.000Z';

beforeEach(() => {
  load.data = null;
  load.error = null;
  load.sensors = null;
});

afterEach(() => {
  setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
  setThousands('none');
});

const fact = (out: string, label: string) =>
  out.match(new RegExp(`${label}</dt><dd[^>]*><span[^>]*>([^<]*)<`))?.[1];

describe('delay', () => {
  it('reads a delay just under an hour as one hour, not sixty minutes', () => {
    expect(delay(timed('2026-01-01T00:00:00.000Z', '2026-01-01T00:59:30.000Z'))).toBe('+1 h');
  });
});

describe('MessageDetails', () => {
  it('shows the load error instead of skeletons that never end', () => {
    load.error = 'Server unavailable';
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(out).toContain('Server unavailable');
  });

  it('lists the raw parameters, not the fix nor alarms a Teltonika does not send', () => {
    load.data = { messages: [message], more: false };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(out).toContain('teltonika.239');
    expect(out).not.toContain('position.valid');
    expect(out).not.toContain('sos');
  });

  it('shows a dash for satellites the device did not report', () => {
    load.data = { messages: [message], more: false };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(fact(out, 'Satellites')).toBe('—');
  });

  it('finds Ignition and Mileage by type, as a unit following a template names them its own way', () => {
    load.data = {
      messages: [{ ...message, sensors: { key: 1, mileage: 12345, signal: 23 } }],
      more: false,
    };
    const reading = (key: string, type: Sensors['sensors'][number]['type']) =>
      ({ key, label: key, type }) as Sensors['sensors'][number];
    load.sensors = {
      sensors: [
        reading('key', 'ignition'),
        reading('mileage', 'mileage'),
        reading('signal', 'custom'),
      ],
    };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect([fact(out, 'Ignition'), fact(out, 'Odometer'), fact(out, 'Signal')]).toEqual([
      'On',
      expect.stringContaining('12'),
      '23',
    ]);
  });

  it('writes the odometer converted, with the reader’s thousands separator, in km and mi', () => {
    const mileage = {
      key: 'mileage',
      label: 'Mileage',
      type: 'mileage',
      unit: 'km',
    } as Sensors['sensors'][number];
    load.data = {
      messages: [{ ...message, sensors: { mileage: 58432.123456 } }],
      more: false,
    };
    load.sensors = { sensors: [mileage] };
    setThousands('comma');
    setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
    expect(fact(renderToStaticMarkup(<MessageDetails unit={unit} at={at} />), 'Odometer')).toBe(
      '58,432.1 km',
    );
    setMeasurement({ speed: 'kmh', distance: 'mi', volume: 'l', temperature: 'c' });
    expect(fact(renderToStaticMarkup(<MessageDetails unit={unit} at={at} />), 'Odometer')).toBe(
      '36,308.0 mi',
    );
  });

  it('keeps an unknown sensor unit as the conversion returned it', () => {
    const mileage = {
      key: 'mileage',
      label: 'Mileage',
      type: 'mileage',
      unit: 'furlongs',
    } as Sensors['sensors'][number];
    load.data = {
      messages: [{ ...message, sensors: { mileage: 1234.567 } }],
      more: false,
    };
    load.sensors = { sensors: [mileage] };
    setMeasurement({ speed: 'kmh', distance: 'mi', volume: 'l', temperature: 'c' });
    expect(fact(renderToStaticMarkup(<MessageDetails unit={unit} at={at} />), 'Odometer')).toBe(
      '1234.6 furlongs',
    );
  });

  it('shows Signal under a template sensor key and name', () => {
    load.data = {
      messages: [{ ...message, sensors: { 't.signal.1': 27 } }],
      more: false,
    };
    load.sensors = {
      sensors: [
        { key: 't.signal.1', label: 'Signal', type: 'custom' } as Sensors['sensors'][number],
      ],
    };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(fact(out, 'Signal')).toBe('27');
  });

  it('does not read a digital sensor keyed signal as Signal', () => {
    load.data = {
      messages: [{ ...message, sensors: { signal: 1 } }],
      more: false,
    };
    load.sensors = {
      sensors: [
        { key: 'signal', label: 'Signal', type: 'customDigital' } as Sensors['sensors'][number],
      ],
    };
    const out = renderToStaticMarkup(<MessageDetails unit={unit} at={at} />);
    expect(fact(out, 'Signal')).toBe('—');
  });
});
