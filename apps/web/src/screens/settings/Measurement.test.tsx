import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { forgetMeasurement } from '@/app/measurement';
import { me } from '@/mock/fixtures/people';
import { SettingsRoutes } from './index';

afterEach(() => forgetMeasurement());

describe('MeasurementRows', () => {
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
