// Where the fleet's events cluster: the pane beside the units that lists the densest hexagons the
// map draws, for one event type or all and a span of days. Both are kept in the address.

import { EVENT_TYPES } from '@routly/contract/plain';
import { useRef, useState } from 'react';
import { api, type EventHotspot, type EventHotspots, type Settings, useLoad } from '@/api';
import { PeriodField } from '@/components/domain/PeriodField';
import { MapPin } from '@/components/icons';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { eventName } from '@/domain/meta';
import { ofDay, type Period, PRESETS, type PresetKey, resolve } from '@/domain/period';
import { day } from '@/format';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import type { UrlPatch } from './url';

const FIRST: PresetKey = '30d';
const NONE: EventHotspot[] = [];
const DAYS = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;

/** False for a day no calendar has, which a Date refuses (month 99) or rolls over (31 February). */
function isDay(ymd: string): boolean {
  const at = new Date(`${ymd}T00:00:00`);
  return !Number.isNaN(at.getTime()) && day(at) === ymd;
}

/** The span `hotspots=` names: a preset, or two days as `2026-12-01..2026-12-10`. */
export function spanOf(raw: string): { key: PresetKey | null; period: Period } {
  const days = DAYS.exec(raw);
  if (days?.[1] && days[2] && isDay(days[1]) && isDay(days[2]))
    return { key: null, period: { from: ofDay(days[1]).from, to: ofDay(days[2]).to } };
  const key = PRESETS.find((p) => p.key === raw)?.key ?? FIRST;
  return { key, period: resolve(key) };
}

export const spanParam = (key: PresetKey | null, period: Period): string =>
  key ?? `${day(new Date(period.from))}..${day(new Date(period.to))}`;

/** An answer with the question it is to, which `useLoad` does not say of the one it keeps. */
type Answered = EventHotspots & { path: string };
const answered = async (path: string): Promise<Answered> => ({
  ...(await api.get<EventHotspots>(path)),
  path,
});

export function useHotspots(set: (patch: UrlPatch, replace?: boolean) => void) {
  const [params] = useKeptSearchParams();
  const [shown, setShown] = useState<EventHotspot | null>(null);
  const raw = params.get('hotspots');
  const type = params.get('hotspotType') ?? '';
  const span = spanOf(raw ?? FIRST);
  const asked = new URLSearchParams();
  if (type) asked.set('type', type);
  if (span.period.from) asked.set('from', span.period.from);
  if (span.period.to) asked.set('to', span.period.to);
  const path = raw === null ? null : `/events/hotspots?${asked}`;
  const { data, error, reload } = useLoad<Answered>(path, undefined, undefined, answered);
  // Until a new question is answered the map keeps the last answer. Once the question has failed,
  // that answer stays away while it is asked again.
  const failed = useRef<string | null>(null);
  if (error) failed.current = path;
  const answer = error || (failed.current === path && data?.path !== path) ? null : data;
  // A picked place belongs to the answer it was picked from. Kept past it, the map would move to a
  // place it does not draw the next time it is mounted.
  const ask = (patch: UrlPatch) => {
    setShown(null);
    set(patch, true);
  };
  return {
    on: raw !== null,
    type,
    span,
    loaded: answer !== null,
    list: answer?.hotspots ?? NONE,
    shown,
    show: (one: EventHotspot) => setShown({ ...one }),
    error,
    reload,
    toggle: (on: boolean) => ask({ hotspots: on ? FIRST : null, hotspotType: null }),
    onType: (next: string) => ask({ hotspotType: next || null }),
    onSpan: (key: PresetKey | null, period: Period) => ask({ hotspots: spanParam(key, period) }),
  };
}

export function HotspotPane({ hotspots }: { hotspots: ReturnType<typeof useHotspots> }) {
  const { type, span, list, loaded, error } = hotspots;
  const types = useLoad<Settings>('/settings').data?.eventTypes ?? EVENT_TYPES;
  // A link may name a type outside the list; the field still has to show what is picked.
  const offered = type && !types.some((one) => one === type) ? [type, ...types] : types;
  return (
    <Panel
      title={m.monitoring_title_hotspots()}
      expandable={false}
      scroll={false}
      // A phone's pane is as wide as its map: the part below it is where a picked place shows. With no
      // place to pick, the pane keeps the height its message needs.
      className={error || (loaded && list.length === 0) ? undefined : 'max-sm:max-h-2/5'}
      onClose={() => hotspots.toggle(false)}
    >
      <div className="flex shrink-0 flex-col items-start gap-2 border-b border-border p-2">
        <Select
          aria-label={m.monitoring_field_hotspot_type()}
          value={type}
          className="w-full"
          onChange={(e) => hotspots.onType(e.currentTarget.value)}
        >
          <option value="">{m.monitoring_select_all_events()}</option>
          {offered.map((one) => (
            <option key={one} value={one}>
              {eventName(one)}
            </option>
          ))}
        </Select>
        <PeriodField
          value={span.period}
          presetKey={span.key}
          presets={PRESETS.map((p) => ({ ...p, period: resolve(p.key) }))}
          onChange={hotspots.onSpan}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <FailedState
            title={m.common_error_unreachable()}
            error={error}
            onRetry={hotspots.reload}
          />
        ) : !loaded ? (
          <Skeletons n={6} className={ROW_SKELETON} />
        ) : list.length === 0 ? (
          <EmptyState icon={<MapPin />} title={m.monitoring_empty_hotspots()} />
        ) : (
          <ol className="divide-y divide-border">
            {list.map((one, i) => (
              <li key={one.cell}>
                <button
                  type="button"
                  onClick={() => hotspots.show(one)}
                  title={m.monitoring_tip_show_hotspot()}
                  className="flex min-h-row w-full items-center gap-2.5 px-4 py-2 text-left hover:bg-muted pointer-coarse:min-h-11"
                >
                  <span className="w-5 shrink-0 text-label text-muted-foreground">{i + 1}</span>
                  {/* Wrapped, not cut: the centre at its end tells two places on one street apart. */}
                  <span className="min-w-0 flex-1 text-body">{one.name}</span>
                  <span className="shrink-0 text-label text-muted-foreground">
                    {m.monitoring_text_hotspot_events({ count: one.events })}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Panel>
  );
}
