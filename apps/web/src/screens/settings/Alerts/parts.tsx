// One action or one filter of an alert, in the panel its row opens one step down.

import {
  ALERT_SUBJECT_MAX,
  ALERT_TEMPLATE_MAX,
  type AlertAction,
  type AlertFilter,
  type Unit,
} from '@routly/contract';
import { type ReactNode, useContext } from 'react';
import type { People } from '@/api';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  ClipboardList,
  Dial,
  Gauge,
  ImageIcon,
  Link2,
  Mail,
  MapPin,
  MessageSquare,
  Send,
  UserRound,
  Video,
} from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { FieldRow, PickRow, SectionRows } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { ROLE_META } from '@/domain/meta';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { MeasuredRows, ScheduleRows } from './condition';
import { ACTION_NAME, type Draft } from './model';
import { PullRows } from './pulls';
import { RecipientRows } from './rows';
import { TemplateField } from './template';
import { ZoneRows } from './zone';

/** What a template may name; a field the firing lacks is left empty. */
export const ALERT_FIELDS = [
  'unit',
  'plate',
  'time',
  'address',
  'speed',
  'value',
  'duration',
  'event',
  'zone',
  'link',
] as const;

const addressList = (text: string) =>
  text
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);

export type CameraUnit = Pick<Unit, 'id' | 'name' | 'plate' | 'model' | 'channels'>;

export function ActionRows({
  action,
  people,
  units,
  pick,
  onChange,
  disabled,
  mailConfigured,
}: {
  action: AlertAction;
  people: People['users'];
  units: CameraUnit[];
  pick: Draft['units'];
  onChange: (next: AlertAction) => void;
  disabled: boolean;
  /** Whether the install has a relay and sender; absent while the answer is still loading. */
  mailConfigured?: boolean;
}) {
  const flat = useContext(FlatHost);
  if (action.kind === 'task')
    return (
      <>
        <SectionRows>
          <PickRow
            icon={UserRound}
            label={m.common_term_assignee()}
            options={[
              { value: '', label: m.common_badge_none() },
              ...people.map((p) => ({ value: p.id, label: p.name })),
            ]}
            value={action.assignee ?? ''}
            onChange={(id) => onChange({ ...action, assignee: id || null })}
            disabled={disabled}
          />
        </SectionRows>
        <TemplateField
          label={m.common_term_note()}
          value={action.note}
          fields={ALERT_FIELDS}
          rows={4}
          blank
          onDraft={(note) => onChange({ ...action, note: note.slice(0, ALERT_TEMPLATE_MAX) })}
          onKeep={(note) => onChange({ ...action, note: note.slice(0, ALERT_TEMPLATE_MAX) })}
          disabled={disabled}
        />
      </>
    );
  if (action.kind === 'video' || action.kind === 'image' || action.kind === 'webhook')
    return (
      <SectionRows>
        <PullRows
          action={action}
          units={units}
          pick={pick}
          onChange={onChange}
          disabled={disabled}
        />
      </SectionRows>
    );
  const recipients = (
    <RecipientRows
      value={action.to}
      people={people}
      onChange={(to) => onChange({ ...action, to })}
      disabled={disabled}
    />
  );
  if (action.kind !== 'email') return <SectionRows>{recipients}</SectionRows>;
  return (
    <>
      <SectionRows>
        {recipients}
        <FieldRow
          icon={Mail}
          label={m.settings_field_addresses()}
          type="email"
          value={(action.addresses ?? []).join(', ')}
          blank
          onInput={(text) => onChange({ ...action, addresses: addressList(text) })}
          onCommit={(text) => onChange({ ...action, addresses: addressList(text) })}
          disabled={disabled}
        />
      </SectionRows>
      {mailConfigured === false ? (
        <p className={cn('pb-2 text-label text-muted-foreground', flat ? 'px-0' : 'px-4')}>
          {m.settings_text_email_no_mail()}
        </p>
      ) : null}
      <TemplateField
        label={m.settings_field_letter_subject()}
        value={action.subject}
        fields={ALERT_FIELDS}
        onDraft={(subject) => onChange({ ...action, subject: subject.slice(0, ALERT_SUBJECT_MAX) })}
        onKeep={(subject) => onChange({ ...action, subject: subject.slice(0, ALERT_SUBJECT_MAX) })}
        disabled={disabled}
      />
      <TemplateField
        label={m.settings_field_letter_body()}
        value={action.body}
        fields={ALERT_FIELDS}
        rows={6}
        blank
        onDraft={(body) => onChange({ ...action, body: body.slice(0, ALERT_TEMPLATE_MAX) })}
        onKeep={(body) => onChange({ ...action, body: body.slice(0, ALERT_TEMPLATE_MAX) })}
        disabled={disabled}
      />
    </>
  );
}

export function FilterRows({
  filter,
  onChange,
  disabled,
}: {
  filter: AlertFilter;
  onChange: (next: AlertFilter) => void;
  disabled: boolean;
}) {
  return (
    <SectionRows>
      {filter.kind === 'schedule' ? (
        <ScheduleRows value={filter} onChange={onChange} disabled={disabled} />
      ) : filter.kind === 'zone' ? (
        <ZoneRows value={filter} onChange={onChange} disabled={disabled} />
      ) : (
        <MeasuredRows value={filter} onChange={onChange} disabled={disabled} />
      )}
    </SectionRows>
  );
}

type Named = { id: string; name: string };
export type Open = { list: 'actions' | 'filters'; index: number };

export const ACTION_ICON: Record<AlertAction['kind'], Icon> = {
  task: ClipboardList,
  email: Mail,
  push: Send,
  popup: MessageSquare,
  video: Video,
  image: ImageIcon,
  webhook: Link2,
};
export const FILTER_ICON: Record<AlertFilter['kind'], Icon> = {
  speed: Gauge,
  sensor: Dial,
  zone: MapPin,
  schedule: CalendarClock,
};
export const FILTER_NAME: Record<AlertFilter['kind'], () => string> = {
  speed: m.common_term_speed,
  sensor: m.common_term_sensor,
  zone: m.settings_select_filter_zone,
  schedule: m.settings_select_filter_schedule,
};

/** The list with one item moved by `by`, or as it was at either end. */
const moved = <T,>(list: T[], at: number, by: -1 | 1): T[] => {
  const to = at + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to] as T, next[at] as T];
  return next;
};

/** Who an action reaches, in the row's value. */
export function actionValue(a: AlertAction, people: Named[]): string {
  if (a.kind === 'task')
    return people.find((p) => p.id === a.assignee)?.name ?? m.common_badge_none();
  if (a.kind === 'video' || a.kind === 'image') return a.channels.join(', ');
  if (a.kind === 'webhook') return URL.parse(a.url ?? '')?.host ?? m.common_badge_none();
  const names = [
    ...a.to.roles.map((r) => ROLE_META[r].label),
    ...people.filter((p) => a.to.userIds.includes(p.id)).map((p) => p.name),
    ...(a.kind === 'email' ? (a.addresses ?? []) : []),
  ];
  return names.length ? names.join(', ') : m.common_badge_none();
}

/** One action or filter, one step down from the alert, its order and removal under the ⋯. */
export function PartPanel({
  open,
  onOpen,
  edit,
  name,
  people,
  units,
  mayWrite,
  footer,
  missing,
  onChange,
  onClose,
  mailConfigured,
  flat = false,
}: {
  open: Open;
  onOpen: (next: Open | null) => void;
  edit: Draft;
  /** The alert's name, the way back. */
  name: string;
  people: People['users'];
  units: CameraUnit[];
  mayWrite: boolean;
  footer: ReactNode;
  /** The first missing part, shown above the footer. */
  missing?: ReactNode;
  onChange: (patch: Partial<Draft>) => void;
  onClose: () => void;
  mailConfigured?: boolean;
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
}) {
  const off = !mayWrite;
  const part = edit[open.list][open.index];
  const list = edit[open.list] as (AlertAction | AlertFilter)[];
  const put = (next: (AlertAction | AlertFilter)[]) => onChange({ [open.list]: next });
  const step = (by: -1 | 1) => {
    put(moved(list, open.index, by));
    onOpen({ ...open, index: open.index + by });
  };
  const isAction = open.list === 'actions';
  return (
    <Panel
      title={
        isAction
          ? ACTION_NAME[(part as AlertAction).kind]()
          : FILTER_NAME[(part as AlertFilter).kind]()
      }
      onBack={() => onOpen(null)}
      path={[{ label: name, onSelect: () => onOpen(null) }]}
      foldable={false}
      expandable={false}
      onClose={onClose}
      flat={flat}
      footer={footer}
      menu={
        mayWrite ? (
          <MoreMenu
            items={[
              ...(isAction
                ? [
                    {
                      label: m.settings_menu_move_up(),
                      icon: <ArrowUp />,
                      disabled: open.index === 0,
                      onSelect: () => step(-1),
                    },
                    {
                      label: m.settings_menu_move_down(),
                      icon: <ArrowDown />,
                      disabled: open.index === list.length - 1,
                      onSelect: () => step(1),
                    },
                  ]
                : []),
              deleteItem(() => {
                put(list.filter((_, i) => i !== open.index));
                onOpen(null);
              }, m.common_button_remove()),
            ]}
          />
        ) : null
      }
    >
      {isAction ? (
        <ActionRows
          action={part as AlertAction}
          people={people}
          units={units}
          pick={edit.units}
          disabled={off}
          mailConfigured={mailConfigured}
          onChange={(next) => put(list.map((x, i) => (i === open.index ? next : x)))}
        />
      ) : (
        <FilterRows
          filter={part as AlertFilter}
          disabled={off}
          onChange={(next) => put(list.map((x, i) => (i === open.index ? next : x)))}
        />
      )}
      {missing}
    </Panel>
  );
}
