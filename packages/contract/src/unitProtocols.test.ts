import { describe, expect, it } from 'vitest';
import {
  DEVICE_KINDS,
  deviceIdOf,
  deviceIdOfUnknownProtocol,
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

  it('uppercases a Streamax N9M DSNO and keeps its leading zeros', () => {
    expect(deviceIdOf('n9m', '00d204c553')).toEqual({ ident: '00D204C553' });
  });

  it('refuses a DSNO that is not 10 letters or digits', () => {
    expect(deviceIdOf('n9m', '00D204C55')).toHaveProperty('error');
    expect(deviceIdOf('n9m', '00D204C5531')).toHaveProperty('error');
    expect(deviceIdOf('n9m', '00D204C55-')).toHaveProperty('error');
  });

  it('lists the protocols in the order the console offers them', () => {
    expect(Object.keys(DEVICE_KINDS)).toEqual(['jt808', 'teltonika', 'n9m']);
    expect(DEVICE_KINDS.teltonika.camera).toBe(false);
    expect(DEVICE_KINDS.jt808.camera).toBe(true);
    expect(DEVICE_KINDS.n9m).toMatchObject({
      name: 'Streamax N9M',
      camera: true,
      alarms: true,
    });
  });
});

describe('a protocol a unit cannot be added with yet', () => {
  it('is named, keeps its ID as the device sent it, and is not offered', () => {
    expect(PROTOCOL_NAMES.howen).toBe('Howen');
    expect(UNIT_PROTOCOLS).toEqual(['jt808', 'teltonika', 'n9m']);
    expect(isDeviceProtocol('howen')).toBe(false);
    expect(deviceIdOf('howen', ' HW-0007 ')).toEqual({ ident: 'HW-0007' });
    expect(deviceIdOf('howen', '  ')).toMatchObject({ error: expect.any(String) });
  });
});

describe('a device ID a unit was added with, whose protocol is unknown', () => {
  it('drops the leading zeros of a JT/T 808 ID and keeps 15 digits whole', () => {
    expect(deviceIdOfUnknownProtocol(' 02081107352 ')).toEqual({ ident: '2081107352' });
    expect(deviceIdOfUnknownProtocol('012345678901234')).toEqual({ ident: '012345678901234' });
  });

  it('uppercases a Streamax N9M ID that carries a letter', () => {
    expect(deviceIdOfUnknownProtocol('00d204c553')).toEqual({ ident: '00D204C553' });
  });

  it('keeps free text and a short number as trimmed', () => {
    expect(deviceIdOfUnknownProtocol(' HW-0007 ')).toEqual({ ident: 'HW-0007' });
    expect(deviceIdOfUnknownProtocol('0007')).toEqual({ ident: '0007' });
  });
});
