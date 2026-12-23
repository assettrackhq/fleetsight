import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { adoptMeasurement, forgetMeasurement } from '@/app/measurement';
import { me } from '@/mock/fixtures/people';
import { SettingsRoutes } from './index';
import { MeasurementRows } from './Measurement';

afterEach(() => forgetMeasurement());

describe('MeasurementRows', () => {
  it('shows the four picks in the house rows with the current choices', () => {
    adoptMeasurement({ speed: 'mph', distance: 'km', volume: 'gal', temperature: 'f' });
    const html = renderToStaticMarkup(<MeasurementRows />);
    for (const label of ['Speed', 'Distance', 'Volume', 'Temperature']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('Miles per hour');
    expect(html).toContain('Kilometres');
    expect(html).toContain('US gallons');
    expect(html).toContain('Fahrenheit');
    expect(html).not.toContain('Save');
  });

  it('opens for a viewer, who may keep their own units', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings/measurement']}>
        <Routes>
          <Route
            path="/settings/*"
            element={
              <SettingsRoutes me={{ ...me, role: 'viewer' }} problem={null} refresh={() => {}} />
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('Speed');
    expect(html).toContain('Temperature');
  });
});
