import { describe, expect, it } from 'vitest';
import { type LookupFn, postSigned, privateAddress, refusedHost } from './outbound.js';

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
    '::ffff:127.0.0.1',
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
});
