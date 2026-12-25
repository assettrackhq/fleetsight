// Objects → Drivers → Driver groups: current live members, with soft-deleted saved groups retained
// in the list and restorable. Membership edits use the same atomic revision as a rename.
import { useEffect, useState } from 'react';
import { can } from '@/access';
import type { DriverGroup } from '@/api';
import { UserRound, Users } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useDriverGroups } from '@/domain/driverGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { GroupFind, GroupPanel } from '../groups';
import { useMe } from '../Shell';
import { DriverMembers } from './members';

type Open = Pick<DriverGroup, 'id' | 'name' | 'revision' | 'driverIds' | 'deletedAt'>;
const fresh = (): Open => ({ id: '', name: '', revision: 0, driverIds: [], deletedAt: null });

export function DriverGroupsPage() {
  const mayWrite = can(useMe(), 'drivers.write');
  const { groups, error, create, update, remove, restore } = useDriverGroups();
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase() ?? '';
  const linked = params.get('group') ?? '';
  const shown = groups?.filter((group) => !q || group.name.toLowerCase().includes(q));
  const group = groups?.find((one) => one.id === (open?.id || linked)) ?? null;
  const missing = linked && groups && !groups.some((one) => one.id === linked);

  const run = async (work: () => Promise<DriverGroup>) => {
    setBusy(true);
    setWriteError(null);
    try {
      return await work();
    } catch (failed) {
      setWriteError((failed as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const changed = (next: DriverGroup) => {
    setOpen(next);
    set('group', next.id);
  };
  const pick = (next: DriverGroup) => {
    setOpen(next);
    set('group', next.id);
  };
  // A typed link opens even a deleted group; the warning below explains why it is not a new choice.
  useEffect(() => {
    if (linked && group && !open) setOpen(group);
  }, [linked, group, open]);

  const columns: Column<DriverGroup>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (one) => (
        <span className="flex items-center gap-2">
          <span className="font-medium">{one.name}</span>
          {one.deletedAt ? <Badge tone="warning">{m.driverGroups_badge_deleted()}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'members',
      header: m.objects_panel_members(),
      align: 'right',
      cell: (one) => <span>{one.driverIds.length}</span>,
    },
  ];

  return (
    <>
      <Problem error={writeError ?? error ?? (missing ? m.common_text_gone() : null)} />
      <SplitView
        editor
        aside={
          open && (group || !open.id) ? (
            <GroupPanel
              key={open.id || 'new'}
              name={open.name || group?.name || ''}
              count={open.driverIds.length}
              icon={UserRound}
              countLabel={m.driverGroups_table_current_members()}
              placeholder={m.driverGroups_button_new()}
              dropBody={m.driverGroups_dialog_delete_body()}
              deletedWarning={open.deletedAt ? m.driverGroups_panel_deleted_warning() : undefined}
              mayWrite={mayWrite && !open.deletedAt}
              busy={busy}
              onClose={() => {
                setOpen(null);
                set('group', null);
              }}
              onRename={async (name) => {
                const before = open;
                const next = await run(() => update(open.id, { revision: open.revision, name }));
                if (next) changed(next);
                else if (before) setOpen(before);
              }}
              onDelete={async () => {
                const next = await run(() => remove(open.id, open.revision));
                if (next) changed(next);
              }}
              {...(open.id
                ? open.deletedAt && mayWrite
                  ? {
                      onRestore: async () => {
                        const next = await run(() => restore(open.id, open.revision));
                        if (next) changed(next);
                      },
                    }
                  : {}
                : {
                    onCreate: async (name: string) => {
                      const next = await run(() => create({ name, driverIds: open.driverIds }));
                      if (next) changed(next);
                    },
                  })}
            />
          ) : null
        }
      >
        {open && (group || !open.id) ? (
          <DriverMembers
            key={open.id || 'new'}
            groupId={open.id || null}
            members={open.driverIds}
            editable={!open.deletedAt}
            busy={busy}
            onMembers={async (driverIds) => {
              if (busy) return;
              const before = open;
              setOpen({ ...open, driverIds });
              if (!open.id) return;
              const next = await run(() => update(open.id, { revision: open.revision, driverIds }));
              if (next) changed(next);
              else setOpen(before);
            }}
          />
        ) : (
          <div className="grid gap-3">
            <GroupFind
              q={q}
              onText={(text) => set('q', text)}
              mayWrite={mayWrite}
              onCreate={() => setOpen(fresh())}
            />
            <Card className="overflow-hidden p-0">
              <DataTable
                rows={shown}
                loading={!groups && !error}
                columns={columns}
                onRowClick={pick}
                empty={
                  <EmptyState
                    icon={<Users />}
                    title={q ? m.common_empty_nothing_matches() : m.driverGroups_empty_none()}
                  />
                }
              />
            </Card>
          </div>
        )}
      </SplitView>
    </>
  );
}
