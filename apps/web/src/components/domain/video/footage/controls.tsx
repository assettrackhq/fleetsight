import type { ReactNode } from 'react';
import { WHY_NOT } from '@/access';
import type { Quality } from '@/api';
import type { Span } from '@/components/domain/video/DayTimeline';
import { Download, Video } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Check } from '@/components/ui/field';
import { MenuCheck } from '@/components/ui/menu';
import { Segmented } from '@/components/ui/tabs';
import { iso } from '@/domain/time';
import { clockExact, size, span as spanOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { MomentField } from './time';

export type { Quality };

/** SD is the camera's sub stream, about a fifth of the data; HD its main one. */
const QUALITY_OPTIONS: { value: Quality; label: string }[] = [
  { value: 'sd', label: m.common_term_sd() },
  { value: 'hd', label: m.common_term_hd() },
];

/**
 * The request for the picked window: its times, a chip per camera, what it will weigh and the
 * button that asks. A section in a pane, a bar under the lanes on a page.
 */
export function RequestControls({
  compact,
  selection,
  moveFrom,
  moveTo,
  estimate,
  lanes,
  off,
  setOff,
  online,
  mayAsk,
  busy,
  channels,
  ask,
  quality,
  setQuality,
  extra,
}: {
  compact: boolean;
  selection: Span;
  moveFrom: (t: number) => void;
  moveTo: (t: number) => void;
  estimate: number;
  lanes: { n: number; name: string }[];
  off: number[];
  setOff: (next: number[]) => void;
  online: boolean;
  mayAsk: boolean;
  busy: boolean;
  channels: number[];
  ask: () => Promise<void>;
  quality: Quality;
  setQuality: (next: Quality) => void;
  /** The caller's own fields, before the quality; the bar only. */
  extra?: ReactNode;
}) {
  const pick = (
    <Segmented
      value={quality}
      onChange={setQuality}
      options={QUALITY_OPTIONS}
      className="shrink-0"
    />
  );
  return compact ? (
    <section className="-mx-3">
      <h3 className="flex items-center gap-2 bg-muted px-4 py-1 text-label font-semibold">
        <MomentField label={m.common_term_from()} value={selection.from} onChange={moveFrom} />
        <span className="text-muted-foreground">–</span>
        <MomentField label={m.common_term_to()} value={selection.to} onChange={moveTo} />
        <span className="tabular-nums ml-auto font-normal text-muted-foreground">
          {spanOf(selection.to - selection.from)}
          {estimate > 0 ? ` · ~${size(estimate)}` : ''}
        </span>
      </h3>
      <ul>
        {lanes.map(({ n, name }) => {
          const on = !off.includes(n);
          return (
            <li key={n} className="px-1.5 border-b border-border/60 last:border-b-0">
              <MenuCheck
                checked={on}
                onChange={() => setOff(on ? [...off, n] : off.filter((c) => c !== n))}
                label={
                  <>
                    <Video className="text-muted-foreground" />
                    {name}
                  </>
                }
              />
            </li>
          );
        })}
      </ul>
      <div className="px-4 pt-1.5">
        {online ? null : (
          <p className="pb-1.5 text-label text-muted-foreground">{m.common_badge_offline()}</p>
        )}
        <div className="flex items-center gap-2">
          {pick}
          <Button
            variant="accent"
            size="sm"
            className="flex-1 justify-center"
            disabled={!mayAsk || busy || channels.length === 0}
            title={mayAsk ? undefined : WHY_NOT}
            onClick={() => void ask()}
          >
            <Download className="size-4" />
            {online ? m.unit_button_request() : m.unit_button_request_when_online()}
          </Button>
        </div>
      </div>
    </section>
  ) : (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body">
      <span className="tabular-nums font-medium">
        {clockExact(iso(selection.from))} – {clockExact(iso(selection.to))}
      </span>
      <span className="text-muted-foreground">
        {spanOf(selection.to - selection.from)}
        {estimate > 0 ? ` · ~${size(estimate)}` : ''}
      </span>
      <div className="flex flex-wrap gap-3">
        {lanes.map(({ n, name }) => (
          <Check
            key={n}
            checked={!off.includes(n)}
            onChange={(on) => setOff(on ? off.filter((c) => c !== n) : [...off, n])}
            label={name}
          />
        ))}
      </div>
      <span className="ml-auto" />
      {extra}
      {pick}
      <Button
        variant="accent"
        disabled={!mayAsk || busy || channels.length === 0}
        title={mayAsk ? undefined : WHY_NOT}
        onClick={() => void ask()}
      >
        <Download className="size-4" />{' '}
        {online ? m.unit_button_request() : m.unit_button_request_when_online()}
      </Button>
    </div>
  );
}
