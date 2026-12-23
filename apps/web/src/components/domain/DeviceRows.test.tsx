import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeviceTypeDialog, idRefusal } from './DeviceRows';

const N9M = '00D204C553';
const IMEI = '861702000000001';

describe('a device type the ID does not fit', () => {
  it('is told apart from one it fits, in both directions', () => {
    expect(idRefusal('teltonika', N9M)).toContain('IMEI');
    expect(idRefusal('n9m', IMEI)).toContain('DSNO');
    expect(idRefusal('teltonika', IMEI)).toBeNull();
    expect(idRefusal('n9m', N9M)).toBeNull();
    expect(idRefusal('n9m', ' ')).toBeNull();
  });

  it('asks for the new ID by its own name and rule, and saves nothing while it is blank', () => {
    const html = renderToStaticMarkup(
      <DeviceTypeDialog protocol="n9m" onClose={() => {}} onSave={() => {}} />,
    );
    expect(html).toContain('Device ID (DSNO)');
    expect(html).toContain('10 letters or digits');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
  });
});
