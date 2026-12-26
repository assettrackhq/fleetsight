// What the Add menu offers: every type a person may make, then the presets that start one.

import {
  SENSOR_TYPES,
  type SensorBody,
  type SensorIcon,
  type SensorKind,
  type SensorType,
  SINGLE_TYPES,
  TYPE_ICON,
} from '@routly/contract';
import { SENSOR_PRESETS } from '@routly/contract/plain';
import { isCameraSensor } from '@/domain/camera';
import { PRESET_NAME, type PresetKey, TYPE_WORD } from './words';

export type AddChoice = {
  type: SensorType;
  icon: SensorIcon;
  unit: string;
  preset?: PresetKey;
  /** A type a unit holds one of, and this unit has it. */
  disabled: boolean;
};

export function addChoices(have: readonly SensorKind[], camera = true): AddChoice[] {
  const types = SENSOR_TYPES.filter((type) => camera || !isCameraSensor({ type })).map((type) => ({
    type,
    icon: TYPE_ICON[type],
    unit: '',
    disabled: SINGLE_TYPES.includes(type) && have.includes(type),
  }));
  const presets = SENSOR_PRESETS.map((p) => ({
    type: p.type,
    icon: p.icon,
    unit: p.unit,
    preset: p.key,
    disabled: false,
  }));
  return [...types, ...presets];
}

export const choiceName = (c: AddChoice) =>
  c.preset ? PRESET_NAME[c.preset]() : TYPE_WORD[c.type]();

/** A sensor not made yet: the formula is the person's to write; a lens covered one watches a channel. */
export const draftOf = (c: AddChoice): SensorBody => ({
  name: choiceName(c),
  type: c.type,
  formula: '',
  unit: c.unit,
  icon: c.icon,
  ...(c.type === 'lensCovered' ? { channel: 1 } : {}),
});
