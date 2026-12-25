import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { Settings, Unit } from '@/api';
import { DialRows } from './connect';
import { mayAddUnits } from './locked';
import { type Draft, NewUnitPanel } from './new';
import { protocolMismatch } from './protocol-step';

const BLANK: Draft = { name: 'Van', plate: '', ident: '', cameraChannels: 2 };
const panel = (draft: Draft) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <NewUnitPanel
        draft={draft}
        onDraft={() => {}}
        busy={false}
        onAdd={() => {}}
        onClose={() => {}}
      />
    </MemoryRouter>,
  );
const addDisabled = (html: string) => /<button[^>]* disabled=""[^>]*>Add</.test(html);

const camera: Settings['camera'] = {
  host: 'hw.example.com',
  jt808: 8808,
  teltonika: 5027,
  n9m: 8810,
  attachments: 7612,
  video: 1078,
  ftp: 21,
  ftpPassive: '30000-30100',
};

describe('adding a device', () => {
  it('first asks what kind of device it is', () => {
    const html = panel(BLANK);
    expect(html).toContain('JT/T 808 camera (BSJ, Jimi, Streamax…)');
    expect(html).toContain('Teltonika tracker');
    expect(html).toContain('Streamax N9M camera (AD Plus…)');
  });

  it('asks a Teltonika tracker for its IMEI and no channels', () => {
    const html = panel({ ...BLANK, protocol: 'teltonika' });
    expect(html).toContain('IMEI');
    expect(html).not.toContain('Channels');
  });

  it('keeps Add off and says the rule while the IMEI is short', () => {
    const html = panel({ ...BLANK, protocol: 'teltonika', ident: '35678901234567' });
    expect(html).toContain('IMEI is 15 digits');
    expect(addDisabled(html)).toBe(true);
    expect(addDisabled(panel({ ...BLANK, protocol: 'teltonika', ident: '356789012345678' }))).toBe(
      false,
    );
  });

  it('asks a JT/T 808 camera for its terminal ID and channels', () => {
    const html = panel({ ...BLANK, protocol: 'jt808' });
    expect(html).toContain('Terminal ID');
    expect(html).toContain('Channels');
  });

  it('asks a Streamax N9M recorder for its DSNO and channels', () => {
    const html = panel({ ...BLANK, protocol: 'n9m' });
    expect(html).toContain('Device ID (DSNO)');
    expect(html).toContain('Channels');
  });

  it('lets Add through for a DSNO typed lowercase and keeps it off while short', () => {
    const html = panel({ ...BLANK, protocol: 'n9m', ident: '00d204c553' });
    expect(addDisabled(html)).toBe(false);
    const short = panel({ ...BLANK, protocol: 'n9m', ident: '00d204c55' });
    expect(short).toContain('Device ID (DSNO) is 10 letters or digits');
    expect(addDisabled(short)).toBe(true);
  });

  it('tells where the device dials: the host and its protocol’s port', () => {
    const html = renderToStaticMarkup(<DialRows camera={camera} protocols={['teltonika']} />);
    expect(html).toContain('hw.example.com');
    expect(html).toContain('5027');
    expect(html).not.toContain('8808');
    expect(html).not.toContain('8810');
  });

  it('tells the Streamax N9M port', () => {
    const html = renderToStaticMarkup(<DialRows camera={camera} protocols={['n9m']} />);
    expect(html).toContain('8810');
  });

  it('offers no new unit to an install whose provider adds them', () => {
    expect(mayAddUnits(true, { unitsLocked: true })).toBe(false);
    expect(mayAddUnits(true, { unitsLocked: false })).toBe(true);
    expect(mayAddUnits(false, { unitsLocked: false })).toBe(false);
  });

  it('says when a device speaks another protocol than it was added as', () => {
    const unit = { expectedProtocol: 'jt808', protocol: 'teltonika' } as Unit;
    expect(protocolMismatch(unit)).toBe(
      'This device speaks Teltonika, not JT/T 808 as it was added',
    );
    expect(protocolMismatch({ ...unit, protocol: 'jt808' })).toBeNull();
  });
});

describe('a unit that speaks a protocol it was not added as', () => {
  it('names a protocol no unit is added as yet', () => {
    expect(protocolMismatch({ expectedProtocol: 'jt808', protocol: 'howen' })).toContain('Howen');
  });
});

it('offers 0 cameras and shows it as chosen, not as two', () => {
  const chosen = (cameraChannels: number) =>
    panel({ ...BLANK, protocol: 'jt808', cameraChannels }).match(
      /aria-(?:pressed|checked|selected)="true"[^>]*>(?:<[^>]*>)*(\d)</,
    )?.[1];
  expect(chosen(0)).toBe('0');
  expect(chosen(2)).toBe('2');
});
