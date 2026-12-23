// The parts a share dialog and the list of links already given out have in common, whether the
// thing shared is a clip or a screen. The dialogs keep their own state and their own endpoint.

import { type ReactNode, useState } from 'react';
import { api, LoadMore, type Settings, useInfinite, useLoad, useSend } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { limits } from '@/app/limits';
import { byColumn, stateColumn } from '@/components/domain/columns';
import { Trash2 } from '@/components/icons';
import { Section } from '@/components/layout/Page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { CopyMark, useCopy } from '@/components/ui/copy';
import { EmptyState } from '@/components/ui/feedback';
import { Input, Row, Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { DAY_MS } from '@/domain/time';
import { ago, at, day, dayTitle } from '@/format';
import { m } from '@/paraglide/messages.js';

export const SHARE_READY = {
  title: m.parts_title_link_ready(),
};

/** The presets offered for a link's life, with the current days as its own option when not a preset. */
export function expiryOptions(days: number, longest: number): number[] {
  const presets = [...new Set([1, ...(longest > 7 ? [7] : []), longest])];
  if (presets.includes(days)) return presets;
  return [...presets, days].sort((a, b) => a - b);
}

/**
 * The days a link is asked for: the owner's setting until the person picks others. Null while the
 * setting is not known; a link asked for with no days gets that setting from the server.
 */
export function useShareDays() {
  const { data } = useLoad<Settings>('/settings');
  const [picked, setPicked] = useState<number | null>(null);
  return {
    days: picked ?? data?.sharing.defaultExpiryDays ?? null,
    setDays: setPicked,
    reset: () => setPicked(null),
  };
}

/**
 * How long a link lasts: a day, a week, as long as a link may, or a moment picked on a
 * calendar. `until` is that moment when one is picked; the presets leave it null.
 */
export function ExpiryRow({
  days,
  onDays,
  until = null,
  onUntil,
}: {
  days: number;
  onDays: (days: number) => void;
  until?: string | null;
  /** Offers the calendar; absent, only the presets show. */
  onUntil?: (until: string | null) => void;
}) {
  // What a datetime-local field reads and writes: the browser's own day and minute.
  const local = (ms: number) => `${day(new Date(ms))}T${new Date(ms).toTimeString().slice(0, 5)}`;
  const longest = limits().shareMostDays;
  const choices = expiryOptions(days, longest);
  const end = until ? Date.parse(until) : Date.now() + days * DAY_MS;
  return (
    <Row
      label={m.common_term_expires()}
      hint={m.parts_text_stops_working({
        day: dayTitle(new Date(end).toISOString()),
        time: new Date(end).toTimeString().slice(0, 5),
      })}
    >
      <div className="flex flex-wrap gap-2">
        <Select
          aria-label={m.common_term_expires()}
          value={until ? 'at' : String(days)}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (v === 'at') onUntil?.(new Date(Date.now() + days * DAY_MS).toISOString());
            else {
              onUntil?.(null);
              onDays(Number(v));
            }
          }}
          className="w-auto"
        >
          {choices.map((d) =>
            d === 1 ? (
              <option key={d} value="1">
                {m.parts_select_in_a_day()}
              </option>
            ) : d === 7 && longest > 7 ? (
              <option key={d} value="7">
                {m.parts_select_in_a_week()}
              </option>
            ) : d === longest ? (
              <option key={d} value={String(longest)}>
                {m.parts_select_longest({ days: longest })}
              </option>
            ) : (
              <option key={d} value={String(d)}>
                {m.parts_select_in_days({ days: d })}
              </option>
            ),
          )}
          {onUntil ? <option value="at">{m.parts_select_on_date()}</option> : null}
        </Select>
        {until && onUntil ? (
          <Input
            type="datetime-local"
            aria-label={m.parts_field_expires_on()}
            value={local(end)}
            min={local(Date.now())}
            max={local(Date.now() + longest * DAY_MS)}
            onChange={(e) => {
              const picked = new Date(e.currentTarget.value);
              if (!Number.isNaN(+picked)) onUntil(picked.toISOString());
            }}
            className="w-auto"
          />
        ) : null}
      </div>
    </Row>
  );
}

export function ShareFooter({
  made,
  busy,
  onClose,
  onMake,
}: {
  made: boolean;
  busy: boolean;
  onClose: () => void;
  onMake: () => void;
}) {
  if (made)
    return (
      <Button variant="accent" size="sm" onClick={onClose}>
        {m.common_button_done()}
      </Button>
    );
  return (
    <>
      <Button variant="ghost" size="sm" onClick={onClose}>
        {m.common_button_cancel()}
      </Button>
      <Button variant="accent" size="sm" disabled={busy} onClick={onMake}>
        {m.parts_button_make_link()}
      </Button>
    </>
  );
}

/** The link and its password, which the server will not show again. */
export function ShareReady({
  made,
}: {
  made: { url: string; password: string; expiresAt: string };
}) {
  const [urlCopied, copyUrl, urlError] = useCopy();
  const [passwordCopied, copyPassword, passwordError] = useCopy();

  const field = (
    value: string,
    inputLabel: string,
    buttonLabel: string,
    copied: boolean,
    copy: (text: string) => Promise<void>,
  ): ReactNode => (
    <div className="flex gap-2">
      <Input
        readOnly
        aria-label={inputLabel}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        variant="outline"
        size="icon"
        className="group/copy"
        data-copied={copied || undefined}
        onClick={() => void copy(value)}
        aria-label={buttonLabel}
      >
        <CopyMark copied={copied} className="size-4" />
      </Button>
    </div>
  );

  return (
    <div className="grid gap-3">
      <Problem error={urlError ?? passwordError} />
      <Row label={m.common_term_link()}>
        {field(made.url, m.common_term_link(), m.parts_tip_copy_link(), urlCopied, copyUrl)}
      </Row>
      <Row label={m.common_term_password()}>
        {field(
          made.password,
          m.common_term_password(),
          m.parts_tip_copy_password(),
          passwordCopied,
          copyPassword,
        )}
      </Row>
      <p className="text-label text-muted-foreground">
        {m.parts_text_expires_on({ day: dayTitle(made.expiresAt) })}
      </p>
    </div>
  );
}

type Given = {
  id: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  opens: number;
};

/** The links an install has given out. `path` lists them and, with the id appended, revokes one. */
export function SharedLinksSection<T extends Given>({
  title,
  path,
  name,
  lead,
}: {
  /** Absent where something around it already names it, such as a dialog; it then shows even empty. */
  title?: string;
  path: string;
  name: (link: T) => string;
  /** What kind of link it is, when the link has more to say than who made it. */
  lead?: (link: T) => string;
}) {
  const { items, total, error: fetchError, more, reload } = useInfinite<T>(path, 'links');
  const { send, busy, error } = useSend();
  const links = items ?? [];
  // The count spans every page, so it comes from the server, not from the pages loaded so far.
  const counted = useLoad<{ active: number }>(`${path}?pageSize=${PAGE_SIZE.count}`);

  if (title && items && links.length === 0) return null;

  async function revoke(id: string) {
    await send(() => api.del(`${path}/${id}`), m.parts_receipt_link_dead());
    reload();
    counted.reload();
  }

  const when = (iso: string) => (
    <span className="text-muted-foreground" title={at(iso)}>
      {ago(iso)}
    </span>
  );
  const columns: Column<T>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (link) => <span className="font-medium">{name(link)}</span>,
    },
    ...(lead ? [{ key: 'lead', header: m.common_term_type(), cell: (link: T) => lead(link) }] : []),
    {
      key: 'opens',
      header: m.parts_table_views(),
      align: 'right',
      hide: 'sm',
      cell: (link) => link.opens,
    },
    {
      key: 'made',
      header: m.parts_table_created(),
      hide: 'sm',
      cell: (link) => when(link.createdAt),
    },
    { key: 'expires', header: m.common_term_expires(), cell: (link) => when(link.expiresAt) },
    stateColumn((link) =>
      link.revokedAt ? (
        <Badge tone="neutral">{m.common_badge_revoked()}</Badge>
      ) : new Date(link.expiresAt).getTime() < Date.now() ? (
        <Badge tone="warning">{m.common_badge_expired()}</Badge>
      ) : (
        <Badge tone="success">{m.common_badge_active()}</Badge>
      ),
    ),
    byColumn((link) => link.createdBy),
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (link) =>
        link.revokedAt ? null : (
          <Button
            variant="ghost"
            size="icon"
            disabled={busy}
            onClick={() => void revoke(link.id)}
            aria-label={m.common_button_revoke()}
          >
            <Trash2 className="size-4" />
          </Button>
        ),
    },
  ];

  const table = (
    <>
      <Problem error={fetchError ?? error} />
      <Card className="overflow-hidden p-0">
        <CardHead
          title={m.parts_title_links()}
          hint={
            counted.data ? m.parts_text_active_count({ count: counted.data.active }) : undefined
          }
        />
        <DataTable
          rows={items ?? undefined}
          loading={!items && !fetchError}
          columns={columns}
          empty={title ? undefined : <EmptyState title={m.parts_empty_no_links()} />}
          after={<LoadMore key={links.length} onMore={more} done={links.length >= total} />}
        />
      </Card>
    </>
  );
  return title ? <Section title={title}>{table}</Section> : table;
}
