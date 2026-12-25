// What a unit group and a zone group share. The open group's panel holds its name, how many it
// holds and deletion; its members are ticked in the table that takes the list's place, which a
// search narrows as it is typed, so the header's tick adds or removes every match at once.

import { type ReactNode, useState } from 'react';
import { FindBar } from '@/components/domain/FindBar';
import { RotateCcw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, TitleInput } from '@/components/ui/panel';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';

export function GroupFind({
  q,
  onText,
  mayWrite,
  onCreate,
}: {
  q: string | undefined;
  onText: (text: string | null) => void;
  mayWrite: boolean;
  onCreate: () => void;
}) {
  return (
    <FindBar
      placeholder={m.objects_field_search_groups()}
      chips={q ? [{ key: 'q', label: q, onRemove: () => onText(null) }] : []}
      picks={[]}
      onText={onText}
      {...(mayWrite ? { create: { label: m.objects_button_new_group(), onSelect: onCreate } } : {})}
    />
  );
}

export function GroupPanel({
  name: saved,
  count,
  icon,
  countLabel,
  placeholder,
  dropBody,
  deletedWarning,
  mayWrite,
  busy = false,
  onClose,
  onRename,
  onDelete,
  onCreate,
  onRestore,
}: {
  name: string;
  count: number;
  icon: Icon;
  /** What it holds: Units, Zones. */
  countLabel: string;
  placeholder: string;
  /** What else a delete takes with it, said in the confirmation. */
  dropBody?: string;
  /** Why this deleted saved group cannot be edited until it is restored. */
  deletedWarning?: string;
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second group. */
  busy?: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  onDelete: () => Promise<void>;
  /** Given for a group not made yet: nothing is kept until Add. */
  onCreate?: (name: string) => void;
  /** Given for a soft-deleted group that may come back. */
  onRestore?: () => Promise<void>;
}) {
  const fresh = onCreate !== undefined;
  const [name, setName] = useState(saved);
  const [dropping, setDropping] = useState(false);
  const rename = () => {
    const next = name.trim();
    if (fresh) return;
    if (next && next !== saved) onRename(next);
    else setName(saved);
  };

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            placeholder={placeholder}
            autoFocus={fresh}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(saved);
            }}
          />
        ) : (
          saved
        )
      }
      foldable={false}
      onClose={onClose}
      footer={
        onCreate ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="accent"
              disabled={busy || !name.trim()}
              onClick={() => onCreate(name.trim())}
            >
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={
        !fresh && (onRestore || mayWrite) ? (
          <MoreMenu
            items={
              onRestore
                ? [
                    {
                      label: m.common_button_restore(),
                      icon: <RotateCcw />,
                      onSelect: () => void onRestore(),
                    },
                  ]
                : [deleteItem(() => setDropping(true))]
            }
          />
        ) : null
      }
    >
      {deletedWarning ? (
        <p role="status" className="border-b border-border px-4 py-2 text-body text-warning">
          {deletedWarning}
        </p>
      ) : null}
      <RowGroup title={m.objects_panel_members()}>
        <ValueRow icon={icon} label={countLabel} value={count} />
      </RowGroup>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => {
          // Closed first: a second press would delete again, and the dialog hides a refusal.
          setDropping(false);
          void onDelete();
        }}
        title={m.common_dialog_delete_name({ name: saved })}
        {...(dropBody ? { body: dropBody } : {})}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}

/**
 * Every row the group could hold, ticked when it does. `text` is what a search matches a row by. A
 * tick, a row click or the header's tick writes the whole member list, in `rows` order; rows the
 * search hides keep what they had.
 */
export function Members<T extends { id: string }>({
  rows,
  columns,
  text,
  members,
  onMembers,
  mayWrite,
  placeholder,
  emptyIcon,
  emptyTitle,
  error,
}: {
  rows: T[] | undefined;
  columns: Column<T>[];
  text: (row: T) => string;
  members: string[];
  onMembers: (ids: string[]) => void;
  mayWrite: boolean;
  placeholder: string;
  emptyIcon: ReactNode;
  emptyTitle: string;
  error?: string | null;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = rows?.filter((row) => !q || text(row).toLowerCase().includes(q));
  const hidden = new Set(members.filter((id) => !shown?.some((row) => row.id === id)));
  const write = (picked: Set<string>) => {
    if (!rows) return;
    onMembers(rows.filter((row) => hidden.has(row.id) || picked.has(row.id)).map((r) => r.id));
  };
  const ticked = new Set(members);
  const flip = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    write(next);
  };

  return (
    <div className="grid gap-3">
      <SearchField
        aria-label={placeholder}
        placeholder={placeholder}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      <Card className="overflow-hidden p-0">
        <DataTable
          rows={shown}
          loading={!rows && !error}
          columns={columns}
          {...(mayWrite
            ? { selected: ticked, onSelect: write, onRowClick: (row: T) => flip(row.id) }
            : {})}
          empty={
            <EmptyState
              icon={emptyIcon}
              title={q ? m.common_empty_nothing_matches() : emptyTitle}
            />
          }
        />
      </Card>
    </div>
  );
}
