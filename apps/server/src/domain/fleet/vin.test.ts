import { expect, it } from 'vitest';
import { decodeVin, readVpic } from './vin.js';

it('reads the fields a fleet cares about out of a vPIC row', () => {
  expect(
    readVpic({
      Make: 'VOLVO TRUCK',
      Model: 'FH',
      ModelYear: '2022',
      BodyClass: 'Truck-Tractor',
      FuelTypePrimary: 'Diesel',
      DisplacementL: '12.8',
      EngineCylinders: '6',
      EngineHP: '500.0',
      PlantCountry: 'SWEDEN',
      Trim: '',
    }),
  ).toEqual({
    make: 'VOLVO TRUCK',
    model: 'FH',
    year: '2022',
    body: 'Truck-Tractor',
    fuel: 'Diesel',
    engine: '12.8 L · 6 cyl · 500 hp',
    country: 'SWEDEN',
  });
});

it('asks nothing for a VIN that cannot be one', async () => {
  expect(await decodeVin('SHORT')).toBeNull();
});
