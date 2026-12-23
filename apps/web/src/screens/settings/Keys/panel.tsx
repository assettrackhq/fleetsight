// A key beside the list: who created it, where it may be used from, what it may do and when it was
// last used, restricting and revoking it under the ⋯.

import type { ApiKey } from '@/api';
import { restrictionsOf } from '@/components/domain/KeyRestrictions';
import {
  Ban,
  History,
  KeyRound,
  ListChecks,
  ShieldCheck,
  Tag,
  UserRound,
} from '@/components/icons';
import { MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { permissionName } from '@/domain/meta';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';

export function KeyPanel({
  apiKey,
  state,
  mayWrite,
  onClose,
  onRestrict,
  onRevoke,
}: {
  apiKey: ApiKey;
  state: string;
  mayWrite: boolean;
  onClose: () => void;
  onRestrict: () => void;
  onRevoke: () => void;
}) {
  const live = state === m.common_badge_active();
  return (
    <Panel
      title={apiKey.name}
      foldable={false}
      onClose={onClose}
      menu={
        mayWrite && !apiKey.revokedAt ? (
          <MoreMenu
            items={[
              ...(live
                ? [
                    {
                      label: m.common_button_key_restrictions(),
                      icon: <ShieldCheck />,
                      onSelect: onRestrict,
                    },
                  ]
                : []),
              { label: m.common_button_revoke(), icon: <Ban />, onSelect: onRevoke, danger: true },
            ]}
          />
        ) : null
      }
    >
      <RowGroup title={m.settings_term_key()}>
        <ValueRow
          icon={UserRound}
          label={m.settings_panel_created_by({ name: apiKey.createdBy })}
          value=""
        />
        <ValueRow
          icon={KeyRound}
          label={m.settings_field_prefix()}
          value={<span className="font-mono text-label">{apiKey.prefix}…</span>}
        />
        <ValueRow icon={Tag} label={m.common_term_status()} value={state} />
        <ValueRow
          icon={History}
          label={m.settings_term_last_used()}
          value={ago(apiKey.lastUsedAt)}
        />
        <ValueRow
          icon={ShieldCheck}
          label={m.common_button_key_restrictions()}
          value={restrictionsOf(apiKey) ?? m.common_badge_none()}
        />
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
    </Panel>
  );
}
