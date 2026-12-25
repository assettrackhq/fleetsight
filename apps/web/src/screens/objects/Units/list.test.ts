import { describe, expect, it } from 'vitest';
import { parseList } from './list';

describe('parseList', () => {
  it('reads a paste from a spreadsheet by its headers, whatever their order and case', () => {
    expect(parseList('Plate\tIMEI\tGroup\nKR 100\t8641\tKraków\nWA 2\t8642\t\n')).toEqual({
      rows: [
        { ident: '8641', plate: 'KR 100', group: 'Kraków' },
        { ident: '8642', plate: 'WA 2' },
      ],
    });
  });

  it('reads a semicolon CSV with quoted cells and a byte order mark', () => {
    const text = '﻿ident;name;channels\r\n"cam;1";"Van ""A""";4\r\n\r\ncam-2;;\r\n';
    expect(parseList(text)).toEqual({
      rows: [{ ident: 'cam;1', name: 'Van "A"', cameraChannels: 4 }, { ident: 'cam-2' }],
    });
  });

  it('reads a comma CSV with a line break inside a quoted cell and no final newline', () => {
    expect(parseList('ident,model,colour\ncam-1,"DC 2,\nrev b",red')).toEqual({
      rows: [{ ident: 'cam-1', model: 'DC 2,\nrev b' }],
    });
  });

  it('says what is missing rather than guessing', () => {
    expect(parseList('plate\nKR 100')).toEqual({ error: 'no_ident' });
    expect(parseList('ident\n')).toEqual({ error: 'empty' });
  });

  it('reads a device type column as the protocol each ID is checked for', () => {
    expect(
      parseList(
        'IMEI,Type\n356789012345678,Teltonika FMC130\n0012345678,JT/T 808\n77,Howen\n00d204c553,Streamax N9M',
      ),
    ).toEqual({
      rows: [
        { ident: '356789012345678', protocol: 'teltonika' },
        { ident: '0012345678', protocol: 'jt808' },
        { ident: '77', protocol: 'Howen' },
        { ident: '00d204c553', protocol: 'n9m' },
      ],
    });
  });
});

it('reads 0 cameras as a count, and an empty cell as none given', () => {
  expect(parseList('ident,channels\ncam-1,0\ncam-2,\ncam-3,  ')).toEqual({
    rows: [{ ident: 'cam-1', cameraChannels: 0 }, { ident: 'cam-2' }, { ident: 'cam-3' }],
  });
});
