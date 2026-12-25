import type { ReactNode } from 'react';
import { timeColumn } from '@/components/domain/columns';
import { ChevronRight } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge, Dot } from '@/components/ui/badge';
import type { Column } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type AuditRow, toolsOf } from './auditRuns';
import {
  actionLabel,
  actionTone,
  type Names,
  parseDetail,
  targetHref,
  targetLabel,
} from './auditText';
import { deliveryFailed, deliveryLabel, driverDeliveries } from './driverDelivery';

/** A link or button inside a row that opens a run must not also open or close it. */
const own = (e: { stopPropagation: () => void }) => e.stopPropagation();

function Action({ row, open }: { row: AuditRow; open: boolean }) {
  if (row.run)
    return (
      <span className="flex items-center gap-2">
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        <span>{m.settings_text_audit_run({ count: row.run.length })}</span>
      </span>
    );
  const tone = actionTone(row.action);
  return (
    <span className={cn('flex items-center gap-2', row.inRun && 'pl-5')}>
      <Dot tone={tone} />
      <span
        className={cn(
          tone === 'danger' && 'font-medium text-danger',
          tone === 'warning' && 'font-medium',
        )}
      >
        {actionLabel(row.action)}
      </span>
    </span>
  );
}

function Detail({ row }: { row: AuditRow }): ReactNode {
  if (row.run) return toolsOf(row.run).join(', ');
  return (
    <span className="flex flex-wrap gap-x-3">
      {parseDetail(row.detail).map(([key, value]) => (
        <span key={key}>
          {key ? `${key}: ` : null}
          <span className="text-foreground">{value}</span>
        </span>
      ))}
    </span>
  );
}

function DriverDeliveries({ detail }: { detail: string | null }) {
  const deliveries = driverDeliveries(detail);
  if (!deliveries.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
      {deliveries.map((one) => (
        <li key={one.key} className="flex max-w-full flex-wrap items-center gap-1.5">
          <code>{one.driverId}</code>
          <span title={m.settings_tip_driver_delivery_ack()}>
            <Badge
              tone={deliveryFailed(one.delivery?.state ?? null, one.error) ? 'danger' : 'neutral'}
            >
              {deliveryLabel(one.delivery?.state ?? null, one.error)}
            </Badge>
          </span>
          {one.error ? <span className="text-destructive break-words">{one.error}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function auditColumns({
  names,
  unitIds,
  open,
  onActor,
}: {
  names: Names;
  /** A unit's id by its id or its ident, the two an audit row may name it by. */
  unitIds: Map<string, string>;
  open: ReadonlySet<string>;
  onActor: (row: AuditRow) => void;
}): Column<AuditRow>[] {
  return [
    { ...timeColumn((row: AuditRow) => row.at), sort: (row) => row.at },
    {
      key: 'actor',
      header: m.common_term_user(),
      sort: (row) => row.actor,
      cell: (row) => (
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            title={m.settings_tip_audit_actor({ name: row.actor })}
            onKeyDown={own}
            className="truncate hover:underline"
            onClick={(e) => {
              own(e);
              onActor(row);
            }}
          >
            {row.actor}
          </button>
          {row.actorKind === 'agent' ? <Badge tone="info">{m.settings_badge_key()}</Badge> : null}
          {row.actorKind === 'alert' ? <Badge tone="info">{m.settings_badge_alert()}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'action',
      header: m.settings_term_action(),
      sort: (row) => row.action,
      cell: (row) => (
        <div>
          <Action row={row} open={open.has(row.id)} />
          <DriverDeliveries detail={row.detail} />
        </div>
      ),
    },
    {
      key: 'target',
      header: m.settings_table_target(),
      hide: 'sm',
      className: 'text-muted-foreground',
      cell: (row) => {
        if (row.run) return null;
        const label = targetLabel(row, names);
        const href = targetHref(row, unitIds);
        return href ? (
          <Link
            to={href}
            onClick={own}
            onKeyDown={own}
            className="hover:text-foreground hover:underline"
          >
            {label}
          </Link>
        ) : (
          label
        );
      },
    },
    {
      key: 'detail',
      header: m.common_term_details(),
      hide: 'md',
      className: 'text-muted-foreground',
      cell: (row) => <Detail row={row} />,
    },
  ];
}
