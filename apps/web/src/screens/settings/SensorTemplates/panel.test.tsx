import type { SensorDef, SensorTemplate, SensorTemplateEntry } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { EntryPanel } from './entry';
import { NewTemplatePanel, nameLeavesToCreate } from './new';
import { TemplatePanel } from './panel';

const entry: SensorTemplateEntry = {
  id: 'e1',
  name: 'Ignition',
  type: 'ignition',
  formulas: ['bit(jt808.status, 1)'],
  unit: '',
  icon: 'key',
  calibration: [],
  min: null,
  max: null,
  validator: null,
  intervals: [],
  digital: null,
  shown: true,
  unavailable: null,
  channel: null,
};

const template: SensorTemplate = { id: 't1', name: 'Truck', entries: [entry], units: 1 };

const system: SensorDef[] = [];

const flat = (child: React.ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <FlatHost.Provider value>{child}</FlatHost.Provider>
    </MemoryRouter>,
  );

describe('sensor template editors', () => {
  it('puts the template name above the sensors group', () => {
    const html = flat(
      <TemplatePanel
        template={template}
        system={system}
        parameters={[]}
        channels={[]}
        mayWrite
        onClose={() => {}}
        onRename={async () => true}
        onDelete={async () => {}}
        onApplied={() => {}}
        flat
      />,
    );
    expect(html.indexOf('Name')).toBeLessThan(html.indexOf('<h3'));
    expect(html).toContain('>Sensors<');
  });

  it('opens the new template editor with its name, from-unit row and sensors group', () => {
    const html = flat(
      <NewTemplatePanel
        units={[{ id: 'u1', name: 'Van' }]}
        onClose={() => {}}
        onCreated={() => {}}
        flat
      />,
    );
    expect(html.indexOf('Name')).toBeLessThan(html.indexOf('From unit'));
    expect(html.indexOf('From unit')).toBeLessThan(html.indexOf('Sensors'));
    expect(html.indexOf('Sensors')).toBeLessThan(html.indexOf('Add sensor'));
    expect(html).toContain('Name the template first');
    expect(html).toMatch(/<input[^>]*autofocus/);
    expect(html).not.toContain('>Cancel<');
  });

  it('does not create on blur when Tab moves from Name into the actions area', () => {
    expect(
      nameLeavesToCreate({ leaving: false, target: true, inBody: true, inActions: true }),
    ).toBe(false);
    expect(
      nameLeavesToCreate({ leaving: false, target: true, inBody: true, inActions: false }),
    ).toBe(true);
    expect(
      nameLeavesToCreate({ leaving: false, target: true, inBody: false, inActions: false }),
    ).toBe(false);
    expect(
      nameLeavesToCreate({ leaving: true, target: false, inBody: false, inActions: false }),
    ).toBe(false);
    expect(
      nameLeavesToCreate({ leaving: false, target: false, inBody: false, inActions: false }),
    ).toBe(true);
  });

  it('puts the entry name above its value group', () => {
    const html = flat(
      <EntryPanel
        entry={entry}
        template={template.name}
        others={[]}
        parameters={[]}
        channels={[]}
        mayWrite
        onBack={() => {}}
        onClose={() => {}}
        onPatch={async () => true}
        onDelete={async () => true}
        flat
      />,
    );
    expect(html.indexOf('Name')).toBeLessThan(html.indexOf('<h3'));
    expect(html).toContain('>Value<');
  });
});
