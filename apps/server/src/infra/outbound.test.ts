import { describe, expect, it } from 'vitest';
import { type LookupFn, pinned, postSigned, privateAddress, refusedHost } from './outbound.js';

describe('outbound', () => {
  it.each([
    '10.0.0.5',
    '127.0.0.1',
    '169.254.169.254',
    '172.20.1.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    'fec0::1',
    '::ffff:127.0.0.1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '198.18.0.1',
    '192.0.0.8',
  ])('holds %s private', (ip) => expect(privateAddress(ip)).toBe(true));

  it.each(['93.184.216.34', '2606:2800:220:1::1'])('lets %s through', (ip) =>
    expect(privateAddress(ip)).toBe(false),
  );

  it('refuses localhost and private literals by name, and passes names it cannot judge', () => {
    expect(refusedHost('localhost')).not.toBeNull();
    expect(refusedHost('api.localhost')).not.toBeNull();
    expect(refusedHost('[::1]')).not.toBeNull();
    expect(refusedHost('hooks.example.com')).toBeNull();
  });

  it('connects to nothing when the name resolves to a private address', async () => {
    const resolve: LookupFn = (_h, _o, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }]);
    expect(await postSigned('https://hooks.example.com/x', '{}', {}, 1000, resolve)).toEqual({
      refused: 'the host resolves to a private address',
    });
  });

  it('refuses when any one answer is private, in either callback shape', async () => {
    const resolve: LookupFn = (_h, _o, cb) =>
      cb(null, [
        { address: '93.184.216.34', family: 4 },
        { address: '::ffff:10.0.0.1', family: 6 },
      ]);
    expect(await postSigned('https://hooks.example.com/x', '{}', {}, 1000, resolve)).toEqual({
      refused: 'the host resolves to a private address',
    });
  });

  it.each(['https://10.0.0.5/x', 'https://[::1]/x', 'https://localhost/x'])(
    'refuses %s without resolving anything',
    async (url) => {
      expect(await postSigned(url, '{}', {}, 1000)).toHaveProperty('refused');
    },
  );

  it('answers the single-address shape and refuses an empty answer', () => {
    const one: LookupFn = (_h, _o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]);
    let answered: unknown[] = [];
    pinned(one)('h', { all: false }, (...args) => {
      answered = args;
    });
    expect(answered).toEqual([null, '93.184.216.34', 4]);
    const none: LookupFn = (_h, _o, cb) => cb(null, []);
    let refused: Error | null = null;
    pinned(none)('h', {}, (err) => {
      refused = err;
    });
    expect((refused as Error | null)?.message).toBe('the host resolves to no address');
  });
});
