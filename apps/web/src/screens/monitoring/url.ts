// What the monitoring screen keeps in the address: the view, the group filter, the picked unit and
// whichever of its panes are open, so a view is a link.
import { useEffect } from 'react';
import { can } from '@/access';
import type { Me, Trip, Unit } from '@/api';
import { hasCamera } from '@/domain/camera';
import { overlayOpen } from '@/lib/keys';
import { useKeptSearchParams } from '@/lib/searchParams';
import { asModule, isVideo } from './modules';

export type UrlPatch = Record<string, string | null>;

const VIEWS = ['map', 'live', 'playback'] as const;

/** The panes a module opens beside itself. */
const PANES: UrlPatch = { event: null, trip: null, sensor: null };
export const CLOSE_MODULE: UrlPatch = { module: null, ...PANES, full: null };
export const CLOSE_UNIT: UrlPatch = { unit: null, ...CLOSE_MODULE };

export function useMonitoringUrl() {
  const [params, setParams] = useKeptSearchParams();
  const module = asModule(params.get('module'));
  const carded = module === 'events' || module === 'trips' || module === 'timeline';

  /**
   * Which unit is picked and which of its modules is open belong in the URL, not in state:
   * the specification asks for `?view=map&unit=12&module=trips`, and a dispatcher who
   * has found something sends the address, not instructions for finding it again.
   * Opening and closing panes adds a history step, so Back walks back through what was open;
   * typing in a filter or changing the period only rewrites the current step.
   */
  function set(patch: UrlPatch, replace = false) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace },
    );
  }

  const sensorKeys =
    module === 'sensors' || module === 'info'
      ? (params.get('sensor') ?? '').split(',').filter(Boolean)
      : [];

  const view = VIEWS.find((v) => v === params.get('view')) ?? 'map';
  return {
    view,
    /** The unit group the list and the map narrow to; an old state filter narrows nothing. */
    group: params.get('group'),
    unitId: params.get('unit'),
    module,
    eventId: carded ? params.get('event') : null,
    /** The picked trip, named by its start as the server names it. */
    tripBegin: carded ? params.get('trip') : null,
    sensorKeys,
    videoHistory: params.get('video') === 'history',
    /** Playback: the units on its clock, its span, the unit its pane shows and the moment. */
    playback: {
      unitIds: (params.get('units') ?? '').split(',').filter(Boolean),
      from: params.get('from'),
      to: params.get('to'),
      focus: params.get('focus'),
      t: params.get('t'),
    },
    set,
    openModule: (key: string) => set({ ...PANES, module: key }),
  };
}

export type MonitoringUrl = ReturnType<typeof useMonitoringUrl>;

/**
 * The address as this person may see the picked unit: a video module of a unit without a camera, and
 * the commands for a person who may send none, are the unit's card. They leave the address, so they
 * do not open on the next unit picked.
 */
export function useUnitUrl(url: MonitoringUrl, unit: Unit | null, me: Me): MonitoringUrl {
  const none =
    (unit !== null && !hasCamera(unit) && isVideo(url.module)) ||
    (url.module === 'commands' && !can(me, 'unit.control'));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `set` is new on every render
  useEffect(() => {
    if (none) url.set({ ...CLOSE_MODULE, video: null }, true);
  }, [none]);
  return none ? { ...url, module: null } : url;
}

/** Esc closes one level, the way a stack of panels is expected to behave. */
export function useEscapeStack(
  url: MonitoringUrl,
  trip: Trip | null,
  closeMedia: (() => void) | null,
) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // A dialog over the page, the palette among them, takes its own Escape first.
      if (event.key !== 'Escape' || overlayOpen()) return;
      if (url.eventId) url.set({ event: null });
      else if (trip) url.set({ trip: null });
      else if (url.sensorKeys.length) url.set({ sensor: null });
      else if (closeMedia) closeMedia();
      else if (url.module) url.set(CLOSE_MODULE);
      else if (url.unitId) url.set({ unit: null });
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
}
