// The two pickers a sensor's look is set with, both setting rows: its icon from a grid of glyphs, and
// a word with the tone it reads in, picked from swatches as the accent is.

import type { SensorIcon, SensorTone, SensorWord } from '@routly/contract';
import { SENSOR_ICONS, SENSOR_TONES, SENSOR_WORD_MAX } from '@routly/contract/plain';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { DialogRow, EditDialog, MenuRow, TextEdit } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { SENSOR_GLYPH, TONE_DOT, TONE_TEXT } from './look';

const ICON_NAME: Record<SensorIcon, () => string> = {
  thermometer: m.parts_select_icon_thermometer,
  fuel: m.common_term_fuel,
  gauge: m.parts_select_icon_gauge,
  key: m.parts_select_icon_key,
  door: m.parts_select_icon_door,
  battery: m.parts_select_icon_battery,
  plug: m.parts_select_icon_plug,
  signal: m.common_term_signal,
  weight: m.parts_select_icon_weight,
  card: m.parts_select_icon_card,
  droplet: m.parts_select_icon_droplet,
  snowflake: m.parts_select_icon_snowflake,
  lock: m.parts_select_icon_lock,
  power: m.parts_select_icon_power,
  hardDrive: m.parts_select_icon_hard_drive,
  cameraOff: m.parts_select_icon_camera_off,
  timer: m.parts_select_icon_timer,
  milestone: m.parts_select_icon_milestone,
  dot: m.parts_select_icon_dot,
};

export const TONE_NAME: Record<SensorTone, () => string> = {
  neutral: m.parts_select_tone_none,
  blue: m.settings_term_paint_blue,
  green: m.settings_term_paint_green,
  yellow: m.settings_term_paint_yellow,
  orange: m.settings_term_paint_orange,
  red: m.settings_term_paint_red,
  purple: m.settings_term_paint_purple,
};

const PICK =
  'grid place-items-center rounded-md hover:bg-muted aria-pressed:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';

/** The icon, its glyph leading the row; the menu is every glyph at once. */
export function IconRow({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: SensorIcon;
  onChange: (icon: SensorIcon) => void;
  disabled?: boolean;
}) {
  return (
    <MenuRow
      icon={SENSOR_GLYPH[value]}
      label={label}
      value={ICON_NAME[value]()}
      disabled={disabled}
      className="min-w-0"
    >
      {(close) => (
        <div className="grid grid-cols-5 gap-0.5">
          {SENSOR_ICONS.map((icon) => {
            const Glyph = SENSOR_GLYPH[icon];
            return (
              <button
                key={icon}
                type="button"
                aria-label={ICON_NAME[icon]()}
                title={ICON_NAME[icon]()}
                aria-pressed={icon === value}
                className={cn(PICK, 'size-row')}
                onClick={() => {
                  onChange(icon);
                  close();
                }}
              >
                <Glyph
                  className={cn('size-4', icon === value ? 'text-accent' : 'text-muted-foreground')}
                />
              </button>
            );
          })}
        </div>
      )}
    </MenuRow>
  );
}

/** Every tone as a dot; neutral is the muted one. */
export function ToneSwatches({
  value,
  onChange,
}: {
  value: SensorTone;
  onChange: (tone: SensorTone) => void;
}) {
  return (
    <div className="flex gap-0.5">
      {SENSOR_TONES.map((tone) => (
        <button
          key={tone}
          type="button"
          aria-label={TONE_NAME[tone]()}
          title={TONE_NAME[tone]()}
          aria-pressed={tone === value}
          className={cn(PICK, 'size-control')}
          onClick={() => onChange(tone)}
        >
          <span
            className={cn(
              'size-3 rounded-full',
              TONE_DOT[tone],
              tone === value && 'ring-2 ring-accent ring-offset-2 ring-offset-card',
            )}
          />
        </button>
      ))}
    </div>
  );
}

const dots = Object.fromEntries(
  SENSOR_TONES.map((tone) => [
    tone,
    ({ className }: { className?: string }) => (
      <span className={cn(className, 'grid place-items-center')}>
        <span className={cn('size-2.5 rounded-full', TONE_DOT[tone])} />
      </span>
    ),
  ]),
) as Record<SensorTone, (p: { className?: string }) => React.JSX.Element>;

function wordTone(tone: SensorTone, word: string) {
  return <span className={cn(tone !== 'neutral' && TONE_TEXT[tone])}>{word}</span>;
}

function WordDialog({
  label,
  value,
  onChange,
  close,
}: {
  label: string;
  value: SensorWord;
  onChange: (word: SensorWord) => unknown;
  close: () => void;
}) {
  const [word, setWord] = useState(value.word);
  const [tone, setTone] = useState(value.tone);
  const next = word.trim();
  const ready = next !== '' && (next !== value.word || tone !== value.tone);
  return (
    <EditDialog
      title={label}
      onClose={close}
      ready={ready}
      onSave={() => onChange({ word: next, tone })}
    >
      <Input
        aria-label={label}
        autoFocus
        data-select=""
        value={word}
        maxLength={SENSOR_WORD_MAX}
        onChange={(e) => setWord(e.currentTarget.value)}
      />
      <ToneSwatches value={tone} onChange={setTone} />
    </EditDialog>
  );
}

/** A word a value reads as, in its tone: a dialog alone, or in a draft form the menu that edits both. */
export function WordRow({
  label,
  value,
  onChange,
  disabled,
  form = false,
}: {
  label: string;
  value: SensorWord;
  onChange: (word: SensorWord) => unknown;
  disabled?: boolean;
  /** A sensor not made yet keeps its own editor until Add. */
  form?: boolean;
}) {
  if (form)
    return (
      <MenuRow
        icon={dots[value.tone]}
        label={label}
        value={wordTone(value.tone, value.word)}
        disabled={disabled}
        className="grid w-72 gap-2 p-2"
        look="editor"
      >
        {(close) => (
          <>
            <TextEdit
              label={label}
              value={value.word}
              maxLength={SENSOR_WORD_MAX}
              close={close}
              onChange={(word) => {
                if (word) onChange({ ...value, word });
              }}
            />
            <ToneSwatches value={value.tone} onChange={(tone) => onChange({ ...value, tone })} />
          </>
        )}
      </MenuRow>
    );
  return (
    <DialogRow
      icon={dots[value.tone]}
      label={label}
      value={wordTone(value.tone, value.word)}
      disabled={disabled}
    >
      {(close) => <WordDialog label={label} value={value} onChange={onChange} close={close} />}
    </DialogRow>
  );
}
