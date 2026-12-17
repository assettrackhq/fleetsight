import { useEffect, useRef } from 'react';
import { api, type Dashboard, type DashboardDefinition, type useSend } from '@/api';
import type { UnitsPick } from '@/components/domain/UnitsField';
import type { useGo } from '@/components/nav';
import { m } from '@/paraglide/messages.js';
import type { Visibility } from './panel.tsx';

type Send = ReturnType<typeof useSend>['send'];

/** The units and groups the bar names, as the query the print and share links carry. */
export function pickQuery({ unitIds, groupIds }: UnitsPick) {
  return (
    (unitIds.length ? `&unitIds=${unitIds.join(',')}` : '') +
    (groupIds.length ? `&groupIds=${groupIds.join(',')}` : '')
  );
}

export function shareOver(dates: { from: string; to: string }, { unitIds, groupIds }: UnitsPick) {
  return {
    ...dates,
    ...(unitIds.length > 0 ? { unitIds } : {}),
    ...(groupIds.length > 0 ? { groupIds } : {}),
  };
}

export function useBoardActions({
  id,
  fresh,
  search,
  name,
  visibility,
  definition,
  send,
  navigate,
  leave,
  onListed,
  onDropped,
}: {
  id: string;
  fresh: boolean;
  search: string;
  name: string;
  visibility: Visibility;
  definition: DashboardDefinition;
  send: Send;
  navigate: ReturnType<typeof useGo>;
  /** Leaves edit mode after a save. */
  leave: () => void;
  onListed: () => void;
  /** The delete dialog is done, whatever came of it. */
  onDropped: () => void;
}) {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function keep() {
    const body = { name: name.trim() || m.dashboards_text_default_name(), visibility, definition };
    const saved = await send(
      () =>
        fresh
          ? api.post<Dashboard>('/dashboards', body)
          : api.patch<Dashboard>(`/dashboards/${id}`, body),
      m.dashboards_receipt_saved(),
    );
    if (!saved) return;
    leave();
    onListed();
    if (fresh && alive.current) navigate(`/dashboards/${saved.id}${search}`, { replace: true });
  }

  async function duplicate() {
    const made = await send(
      () =>
        api.post<Dashboard>('/dashboards', {
          name: m.common_text_copy_name({ name }),
          visibility,
          definition,
        }),
      m.dashboards_receipt_duplicated(),
    );
    if (made) {
      onListed();
      if (alive.current) navigate(`/dashboards/${made.id}${search}`);
    }
  }

  async function drop() {
    const gone = await send(async () => {
      await api.del(`/dashboards/${id}`);
      return true;
    }, m.dashboards_receipt_deleted());
    onDropped();
    if (gone) {
      onListed();
      if (alive.current) navigate('/dashboards');
    }
  }

  return { keep, duplicate, drop };
}
