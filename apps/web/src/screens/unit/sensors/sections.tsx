// The sensor panel's sections under its name: what the value is, the words it reads as, and the
// logic that joins it to the unit's other sensors. Each row sends its change the moment it is made.

import {
  type Channel,
  DIGITAL_TYPES,
  SENSOR_TYPES,
  SENSOR_VALIDATIONS,
  type SensorBody,
  type SensorDef,
  type SensorPatch,
  type SensorType,
  type SensorValidationMode,
  SINGLE_TYPES,
  TYPE_ICON,
} from '@routly/contract';
import { SENSOR_UNIT_MAX } from '@routly/contract/plain';
import { sensorGlyph } from '@/components/domain/sensors/look';
import { IconRow, WordRow } from '@/components/domain/sensors/pickers';
import { Ban, Blend, Eye, Hash, Ruler, ShieldCheck, Tag, Video } from '@/components/icons';
import { PaneSection } from '@/components/ui/panel';
import {
  FieldRow,
  NumberFieldRow,
  PickRow,
  SectionRows,
  SegmentRow,
  SwitchRow,
  TextRow,
} from '@/components/ui/setting-rows';
import { isCameraSensor } from '@/domain/camera';
import { m } from '@/paraglide/messages.js';
import { numberOf, typedOr } from './calibration';
import { TYPE_WORD } from './words';

/** A sensor, or a template's entry: the sections read every field but the formula. */
export type Shown = Omit<SensorBody, 'formula'> | SensorDef;

export type SectionProps = {
  sensor: Shown;
  /** The unit's sensors but this one. */
  others: SensorDef[];
  change: (patch: Omit<SensorPatch, 'formula'>) => unknown;
  disabled: boolean;
  /** A sensor not made yet keeps its fields inline until Add. */
  form: boolean;
};

export const isDigital = (type: Shown['type']) => DIGITAL_TYPES.includes(type as SensorType);

/** The type, then the slot for the formula, then what the value is measured in and drawn as. */
export function ValueSection({
  sensor,
  others,
  change,
  disabled,
  form,
  onRetype,
  formula,
  camera,
}: SectionProps & {
  camera: boolean;
  onRetype: (type: SensorType) => void;
  formula: React.ReactNode;
}) {
  const taken = others.map((s) => s.type);
  const types = SENSOR_TYPES.filter(
    (t) =>
      t === sensor.type ||
      ((camera || !isCameraSensor({ type: t })) &&
        !(SINGLE_TYPES.includes(t) && taken.includes(t))),
  );
  const typeOptions = [...types, ...(sensor.type === 'system' ? ['system' as const] : [])].map(
    (t) => {
      const Glyph = sensorGlyph(t === 'system' ? 'dot' : TYPE_ICON[t]);
      return {
        value: t,
        label: TYPE_WORD[t](),
        icon: <Glyph className="size-4 text-muted-foreground" />,
      };
    },
  );
  return (
    <PaneSection title={m.unit_panel_value()}>
      <SectionRows>
        <PickRow
          icon={Tag}
          label={m.common_term_type()}
          value={sensor.type}
          options={typeOptions}
          onChange={(t) => onRetype(t as SensorType)}
          disabled={disabled}
        />
        {formula}
        {form ? (
          <FieldRow
            icon={Ruler}
            label={m.unit_field_measure_unit()}
            value={sensor.unit ?? ''}
            maxLength={SENSOR_UNIT_MAX}
            blank
            onInput={(unit) => change({ unit })}
            onCommit={(unit) => change({ unit })}
            disabled={disabled}
          />
        ) : (
          <TextRow
            icon={Ruler}
            label={m.unit_field_measure_unit()}
            value={sensor.unit ?? ''}
            maxLength={SENSOR_UNIT_MAX}
            onChange={(unit) => change({ unit })}
            disabled={disabled}
          />
        )}
        <IconRow
          label={m.settings_term_icon()}
          value={sensor.icon ?? 'dot'}
          onChange={(icon) => change({ icon })}
          disabled={disabled}
        />
      </SectionRows>
    </PaneSection>
  );
}

/** A digital sensor's two words; a sensor without its own reads On and Off. */
export function ReadsAsSection({ sensor, change, disabled, form }: SectionProps) {
  const words = sensor.digital ?? {
    on: { word: m.common_badge_on(), tone: 'neutral' as const },
    off: { word: m.common_badge_off(), tone: 'neutral' as const },
  };
  return (
    <PaneSection title={m.unit_panel_reads_as()}>
      <SectionRows>
        <WordRow
          label={m.common_badge_on()}
          value={words.on}
          form={form}
          onChange={(on) => change({ digital: { ...words, on } })}
          disabled={disabled}
        />
        <WordRow
          label={m.common_badge_off()}
          value={words.off}
          form={form}
          onChange={(off) => change({ digital: { ...words, off } })}
          disabled={disabled}
        />
      </SectionRows>
    </PaneSection>
  );
}

const MODE_WORD: Record<SensorValidationMode, () => string> = {
  and: m.unit_select_validation_and,
  or: m.unit_select_validation_or,
  gate: m.unit_select_validation_gate,
  bitAnd: m.unit_select_validation_bit_and,
  bitOr: m.unit_select_validation_bit_or,
  add: m.unit_select_validation_add,
  sub: m.unit_select_validation_sub,
  subFrom: m.unit_select_validation_sub_from,
  mul: m.unit_select_validation_mul,
  div: m.unit_select_validation_div,
  divInto: m.unit_select_validation_div_into,
  fallback: m.unit_select_validation_fallback,
};

/** Which sensor validates this one and how, the value used when there is none, and where it shows. */
export function LogicSection({
  sensor,
  others,
  change,
  disabled,
  form,
  channels,
}: SectionProps & { channels: Channel[] }) {
  const validator = sensor.validator ?? null;
  const unavailable = sensor.unavailable ?? null;
  const channel = sensor.channel ?? null;
  const lenses = channels.map((c, i) => ({ value: String(i + 1), label: c.name }));
  if (channel !== null && !lenses.some((l) => l.value === String(channel)))
    lenses.push({ value: String(channel), label: String(channel) });
  return (
    <PaneSection title={m.unit_panel_logic()}>
      <SectionRows>
        {sensor.type === 'lensCovered' && channel !== null ? (
          <PickRow
            icon={Video}
            label={m.unit_field_channel()}
            value={String(channel ?? '')}
            options={lenses}
            onChange={(v) => change({ channel: Number(v) })}
            disabled={disabled}
          />
        ) : null}
        <PickRow
          icon={ShieldCheck}
          label={m.unit_field_validator()}
          value={validator?.sensorId ?? ''}
          options={[
            { value: '', label: m.common_badge_none() },
            ...others.map((s) => ({ value: s.id, label: s.name })),
          ]}
          onChange={(id) =>
            change({ validator: id ? { sensorId: id, mode: validator?.mode ?? 'and' } : null })
          }
          disabled={disabled}
        />
        {validator ? (
          <PickRow
            icon={Blend}
            label={m.unit_field_validation()}
            value={validator.mode}
            options={SENSOR_VALIDATIONS.map((v) => ({ value: v, label: MODE_WORD[v]() }))}
            onChange={(mode) =>
              change({ validator: { ...validator, mode: mode as SensorValidationMode } })
            }
            disabled={disabled}
          />
        ) : null}
        <SegmentRow
          icon={Ban}
          label={m.unit_field_missing()}
          value={unavailable === null ? 'skip' : 'use'}
          options={[
            { value: 'skip', label: m.unit_select_skip() },
            { value: 'use', label: m.unit_select_use_value() },
          ]}
          onChange={(v) => change({ unavailable: v === 'skip' ? null : 0 })}
          disabled={disabled}
        />
        {unavailable === null ? null : form ? (
          <NumberFieldRow
            icon={Hash}
            label={m.unit_field_value()}
            value={unavailable}
            parse={(text) => {
              if (text.trim() === '') return undefined;
              return numberOf(text) ?? undefined;
            }}
            mono
            blank={false}
            onValue={(next) => (next === null ? false : change({ unavailable: next }))}
            disabled={disabled}
          />
        ) : (
          <TextRow
            icon={Hash}
            label={m.unit_field_value()}
            value={String(unavailable)}
            inputMode="decimal"
            mono
            blank={false}
            validate={(text) => (numberOf(text) === null ? m.settings_error_number() : null)}
            onChange={(text) => {
              const n = typedOr(text, unavailable);
              if (n !== unavailable) return change({ unavailable: n });
            }}
            disabled={disabled}
          />
        )}
        <SwitchRow
          icon={Eye}
          label={m.unit_field_shown()}
          checked={sensor.shown ?? true}
          onChange={(shown) => change({ shown })}
          disabled={disabled}
        />
      </SectionRows>
    </PaneSection>
  );
}
