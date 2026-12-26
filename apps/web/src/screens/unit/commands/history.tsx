import type { ReactNode } from 'react';
import type { UnitCommand } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { dayAt } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, carried, replyOf, STATE_META } from './meta';

type One = Column<UnitCommand>;
type Columns = [asked: One, command: One, state: One, reply: One, act: One];

/** Every command this unit was sent, newest first, with what the device said back. */
export function CommandHistory({
  commands,
  loading,
  mayWithdraw,
  onWithdraw,
  busy,
  pager,
  narrow = false,
}: {
  commands: UnitCommand[] | null;
  loading: boolean;
  mayWithdraw: (c: UnitCommand) => boolean;
  onWithdraw: (id: string) => void;
  busy: boolean;
  pager: ReactNode;
  /** In a pane: what was sent, when and its answer in one column, how it stands in the other. */
  narrow?: boolean;
}) {
  const wide: Columns = [
    {
      key: 'asked',
      header: m.commands_table_asked(),
      cell: (c) => (
        <div className="flex flex-col">
          <span className="tabular-nums">{dayAt(c.createdAt)}</span>
          <span className="truncate text-label text-muted-foreground">
            {c.askedBy ? m.commands_text_by({ name: c.askedBy }) : m.commands_text_system()}
          </span>
        </div>
      ),
      className: 'w-36 whitespace-nowrap',
    },
    {
      key: 'command',
      header: m.commands_table_command(),
      cell: (c) => (
        <div className="min-w-0">
          <p className="font-medium">{COMMAND_LABEL[c.name]()}</p>
          {carried(c) ? (
            <p className="truncate font-mono text-label text-muted-foreground">{carried(c)}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'state',
      header: m.commands_table_state(),
      cell: (c) => (
        <div className="flex flex-col items-start gap-0.5">
          <Badge tone={STATE_META[c.state].tone}>{STATE_META[c.state].label}</Badge>
          {c.attempts > 1 ? (
            <span className="text-label text-muted-foreground">
              {m.commands_badge_attempts({ count: c.attempts })}
            </span>
          ) : null}
          {c.rttMs !== null ? (
            <span className="tabular-nums text-label text-muted-foreground">
              {m.commands_text_rtt({ ms: c.rttMs })}
            </span>
          ) : null}
          {c.state === 'queued' ? (
            <span className="text-label text-muted-foreground">
              {m.commands_text_expires({ at: dayAt(c.expiresAt) })}
            </span>
          ) : null}
        </div>
      ),
      className: 'w-40',
    },
    {
      key: 'reply',
      header: m.commands_table_reply(),
      cell: (c) => {
        const said = replyOf(c);
        return said ? (
          <pre
            className={cn(
              'whitespace-pre-wrap font-mono text-label',
              narrow ? 'wrap-anywhere' : 'break-all',
              said.failed && 'text-danger',
            )}
          >
            {said.text}
          </pre>
        ) : null;
      },
      hide: 'sm',
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      className: 'w-24',
      cell: (c) =>
        c.state === 'queued' && mayWithdraw(c) ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={m.commands_button_withdraw_label({
              command: COMMAND_LABEL[c.name](),
              at: dayAt(c.createdAt),
            })}
            onClick={() => onWithdraw(c.id)}
          >
            {m.commands_button_withdraw()}
          </Button>
        ) : null,
    },
  ];
  const [, command, state, reply, act] = wide;
  const columns = narrow
    ? [
        {
          ...command,
          cell: (c: UnitCommand) => (
            <div className="grid gap-0.5 py-1">
              {command.cell(c)}
              <span className="wrap-anywhere text-label text-muted-foreground tabular-nums">
                {dayAt(c.createdAt)}{' '}
                {c.askedBy ? m.commands_text_by({ name: c.askedBy }) : m.commands_text_system()}
              </span>
              {reply.cell(c)}
            </div>
          ),
          // No wider than what the other column leaves, so all of it wraps rather than widen the pane.
          className: 'w-full max-w-0 whitespace-normal align-top!',
        },
        {
          ...state,
          cell: (c: UnitCommand) => (
            <div className="grid justify-items-start gap-1 py-1">
              {state.cell(c)}
              {act.cell(c)}
            </div>
          ),
          // As narrow as its longest word: the times under the state wrap.
          className: 'w-0 whitespace-normal align-top!',
        },
      ]
    : wide;

  return (
    <Card>
      <CardHead title={m.commands_panel_history()} />
      <DataTable
        rows={commands ?? (loading ? undefined : [])}
        columns={columns}
        loading={loading}
        // A failed load has no rows to call none: the card above says why.
        empty={
          commands ? (
            <EmptyState title={m.commands_empty_none()} text={m.commands_empty_none_text()} />
          ) : null
        }
      />
      {pager}
    </Card>
  );
}
