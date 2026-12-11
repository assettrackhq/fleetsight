// A key beside the list: what it may do and when it was last used, revoking it under the ⋯. A new
// key is made in the same place; its secret is shown once, after.

import { type Action, keyCeiling } from '@/access';
import type { ApiKey, Role } from '@/api';
import { Ban, CalendarClock, History, KeyRound, ListChecks, Shield, Tag } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import {
  MenuRow,
  Options,
  PickRow,
  RowGroup,
  TextRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { permissionName, ROLE_META, ROLES } from '@/domain/meta';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';

export type KeyDraft = { name: string; role: Role; actions: Action[]; days: string };

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_META[r].label }));

const EXPIRY = [
  { value: '7', label: m.settings_select_a_week() },
  { value: '30', label: m.settings_select_a_month() },
  { value: '90', label: m.settings_select_three_months() },
  { value: '365', label: m.settings_select_a_year() },
];

export function KeyPanel({
  apiKey,
  state,
  mayWrite,
  onClose,
  onRevoke,
}: {
  apiKey: ApiKey;
  state: string;
  mayWrite: boolean;
  onClose: () => void;
  onRevoke: () => void;
}) {
  return (
    <Panel
      title={apiKey.name}
      foldable={false}
      onClose={onClose}
      menu={
        mayWrite && !apiKey.revokedAt ? (
          <MoreMenu
            items={[
              { label: m.common_button_revoke(), icon: <Ban />, onSelect: onRevoke, danger: true },
            ]}
          />
        ) : null
      }
    >
      <RowGroup title={m.settings_term_key()}>
        <ValueRow
          icon={KeyRound}
          label={m.settings_field_prefix()}
          value={<span className="font-mono text-label">{apiKey.prefix}…</span>}
        />
        <ValueRow
          icon={Shield}
          label={m.settings_term_role()}
          value={ROLE_META[apiKey.role].label}
        />
        <ValueRow icon={Tag} label={m.common_term_state()} value={state} />
      </RowGroup>
      <RowGroup title={m.settings_term_permissions()}>
        {apiKey.actions.length === 0 ? (
          <ValueRow
            icon={ListChecks}
            label={m.settings_field_actions()}
            value={m.common_badge_none()}
          />
        ) : (
          apiKey.actions.map((action) => (
            <ValueRow key={action} icon={ListChecks} label={permissionName(action)} value="" />
          ))
        )}
      </RowGroup>
      <RowGroup title={m.settings_panel_use()}>
        <ValueRow
          icon={History}
          label={m.settings_term_last_used()}
          value={ago(apiKey.lastUsedAt)}
        />
        <ValueRow
          icon={CalendarClock}
          label={m.common_term_expires()}
          value={ago(apiKey.expiresAt)}
        />
      </RowGroup>
    </Panel>
  );
}

export function NewKeyPanel({
  draft,
  onDraft,
  busy,
  onMake,
  onClose,
}: {
  draft: KeyDraft;
  onDraft: (draft: KeyDraft) => void;
  busy: boolean;
  onMake: () => void;
  onClose: () => void;
}) {
  return (
    <Panel
      title={m.settings_button_new_key()}
      foldable={false}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="accent"
            disabled={busy || !draft.name || draft.actions.length === 0}
            onClick={onMake}
          >
            {m.settings_button_make_key()}
          </Button>
        </div>
      }
    >
      <KeyFields draft={draft} onDraft={onDraft} />
    </Panel>
  );
}

/** What a key is asked for: its name, role, actions and term. A new key and a terminal's sign-in
 *  both ask the same four things. */
export function KeyFields({
  draft,
  onDraft,
}: {
  draft: KeyDraft;
  onDraft: (draft: KeyDraft) => void;
}) {
  const ceiling = keyCeiling(draft.role);
  return (
    <RowGroup title={m.settings_term_key()}>
      <TextRow
        icon={Tag}
        label={m.common_term_name()}
        value={draft.name}
        placeholder={m.settings_field_key_name_placeholder()}
        onChange={(name) => onDraft({ ...draft, name })}
      />
      <PickRow
        icon={Shield}
        label={m.settings_term_role()}
        options={ROLE_OPTIONS}
        value={draft.role}
        // A key never carries more than its role, so a new role starts from its whole ceiling.
        onChange={(role) =>
          onDraft({ ...draft, role: role as Role, actions: keyCeiling(role as Role) })
        }
      />
      <MenuRow
        icon={ListChecks}
        label={m.settings_term_permissions()}
        value={m.settings_select_count_of({ count: draft.actions.length, all: ceiling.length })}
      >
        {() => (
          <Options
            options={ceiling.map((a) => ({ value: a, label: permissionName(a) }))}
            on={(a) => draft.actions.includes(a as Action)}
            onPick={(a) =>
              onDraft({
                ...draft,
                actions: ceiling.filter((one) =>
                  one === a ? !draft.actions.includes(one) : draft.actions.includes(one),
                ),
              })
            }
          />
        )}
      </MenuRow>
      <PickRow
        icon={CalendarClock}
        label={m.settings_field_expires_in()}
        options={EXPIRY}
        value={draft.days}
        onChange={(days) => onDraft({ ...draft, days })}
      />
    </RowGroup>
  );
}
