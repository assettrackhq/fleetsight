import { describe, expect, it } from 'vitest';
import {
  DEVICE_KINDS,
  deviceIdOf,
  isDeviceProtocol,
  PROTOCOL_NAMES,
  UNIT_PROTOCOLS,
} from './unitProtocols.js';

describe('a device ID read for its protocol', () => {
  it('keeps the 15 digits of a Teltonika IMEI typed with spaces and dashes', () => {
    expect(deviceIdOf('teltonika', '3567 8901-2345 678')).toEqual({ ident: '356789012345678' });
  });

  it('refuses an IMEI that is not 15 digits', () => {
    expect(deviceIdOf('teltonika', '35678901234567')).toHaveProperty('error');
    expect(deviceIdOf('teltonika', '35678901234567A')).toHaveProperty('error');
  });

  it('drops the leading zeros of a JT/T 808 terminal ID, as the gateway matches it', () => {
    expect(deviceIdOf('jt808', '0012345678')).toEqual({ ident: '12345678' });
  });

  it('refuses a terminal ID of zeros, letters, or the wrong length', () => {
    expect(deviceIdOf('jt808', '000000')).toHaveProperty('error');
    expect(deviceIdOf('jt808', '12AB56')).toHaveProperty('error');
    expect(deviceIdOf('jt808', '12345')).toHaveProperty('error');
    expect(deviceIdOf('jt808', '123456789012345678901')).toHaveProperty('error');
  });

  it('lists the protocols in the order the console offers them', () => {
    expect(Object.keys(DEVICE_KINDS)).toEqual(['jt808', 'teltonika']);
    expect(DEVICE_KINDS.teltonika.camera).toBe(false);
    expect(DEVICE_KINDS.jt808.camera).toBe(true);
  });
});

describe('a protocol a unit cannot be added with yet', () => {
  it('is named, keeps its ID as the device sent it, and is not offered', () => {
    expect(PROTOCOL_NAMES.howen).toBe('Howen');
    expect(UNIT_PROTOCOLS).toEqual(['jt808', 'teltonika']);
    expect(isDeviceProtocol('howen')).toBe(false);
    expect(deviceIdOf('howen', ' HW-0007 ')).toEqual({ ident: 'HW-0007' });
    expect(deviceIdOf('howen', '  ')).toMatchObject({ error: expect.any(String) });
  });
});
