import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  blankNewUnit,
  newUnitBody,
  newUnitDirty,
  newUnitError,
  PROTOCOL_NAMES,
  UNIT_PROTOCOLS,
} from './drafts';

describe('new unit draft', () => {
  test('requires a name and device ID before anything is sent', () => {
    expect(newUnitError(blankNewUnit())).toBe("Enter the unit's name.");
    expect(newUnitError({ ...blankNewUnit(), name: '  ' })).toBe("Enter the unit's name.");
    expect(newUnitError({ ...blankNewUnit(), name: 'Van', ident: ' ' })).toBe(
      'Enter the device ID.',
    );
    expect(newUnitBody(blankNewUnit())).toEqual({
      body: null,
      error: "Enter the unit's name.",
    });
  });

  test('sends only filled typed NewUnit fields and omits untouched options', () => {
    expect(
      newUnitBody({
        name: '  Van 7 ',
        ident: ' 0012345678 ',
        plate: '  ',
        model: ' ',
      }),
    ).toEqual({ body: { name: 'Van 7', ident: '0012345678' }, error: null });
    expect(
      newUnitBody({
        name: 'Van 7',
        ident: '1234567890',
        plate: ' P-1 ',
        model: ' Cargo ',
        protocol: 'jt808',
        cameraChannels: 16,
      }),
    ).toEqual({
      body: {
        name: 'Van 7',
        ident: '1234567890',
        plate: 'P-1',
        model: 'Cargo',
        protocol: 'jt808',
        cameraChannels: 16,
      },
      error: null,
    });
  });

  test('keeps an explicit no-camera null and rejects channels outside 1 to 16', () => {
    expect(
      newUnitBody({
        name: 'Van',
        ident: '123456',
        plate: '',
        model: '',
        cameraChannels: null,
      }),
    ).toEqual({
      body: { name: 'Van', ident: '123456', cameraChannels: null },
      error: null,
    });
    for (const cameraChannels of [0, 17, 1.5, Number.NaN]) {
      expect(
        newUnitBody({ name: 'Van', ident: '123456', plate: '', model: '', cameraChannels }),
      ).toEqual({
        body: null,
        error: 'Camera channels must be 1 to 16, or no camera.',
      });
    }
  });

  test('reports whether anything was typed', () => {
    expect(newUnitDirty(blankNewUnit())).toBe(false);
    expect(newUnitDirty({ ...blankNewUnit(), plate: 'P-1' })).toBe(true);
    expect(newUnitDirty({ ...blankNewUnit(), protocol: 'teltonika' })).toBe(true);
    expect(newUnitDirty({ ...blankNewUnit(), cameraChannels: null })).toBe(true);
  });
});

describe('new unit protocol values', () => {
  test('come from the contract add-unit enum and carry its installer labels', () => {
    const contract = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../../packages/contract/openapi.json'), 'utf8'),
    ) as {
      components: {
        schemas: {
          NewUnit: {
            properties: {
              protocol: {
                enum: string[];
                'x-routly-protocol-names': Record<string, string>;
              };
            };
          };
        };
      };
    };
    const contractProtocol = contract.components.schemas.NewUnit.properties.protocol;
    expect(UNIT_PROTOCOLS).toEqual(contractProtocol.enum);
    expect(PROTOCOL_NAMES).toEqual(contractProtocol['x-routly-protocol-names']);
  });
});
