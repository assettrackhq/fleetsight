// The template a unit follows, the first row of its Sensors card. Applying one and leaving it are
// each confirmed: applying names the own sensors the template's take the place of.

import type { SensorDef, SensorTemplateRef, SensorTemplates } from '@fleetsight-core/contract';
import { useState } from 'react';
import { useLoad } from '@/api';
import { LayoutTemplate } from '@/components/icons';
import { Confirm } from '@/components/ui/modal';
import { PickRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { clashes } from './follow';

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

export function TemplateRow({
  defs,
  following,
  mayWrite,
  onFollow,
}: {
  defs: SensorDef[];
  following: SensorTemplateRef | null;
  mayWrite: boolean;
  onFollow: (templateId: string | null) => void;
}) {
  const { data } = useLoad<SensorTemplates>('/sensor-templates');
  // The choice waiting on the confirm: a template's id, null to leave, undefined for none.
  const [asked, setAsked] = useState<string | null | undefined>(undefined);
  const templates = data?.templates ?? [];
  const target = templates.find((t) => t.id === asked);
  const removed = target ? clashes(defs, target) : [];
  const options = [
    { value: '', label: m.common_badge_none() },
    // The one followed shows while the list is still on its way.
    ...(following && !templates.some((t) => t.id === following.id)
      ? [{ value: following.id, label: following.name }]
      : []),
    ...templates.map((t) => ({ value: t.id, label: t.name })),
  ];
  return (
    <li className="contents">
      <PickRow
        icon={LayoutTemplate}
        label={m.common_term_template()}
        options={options}
        value={following?.id ?? ''}
        disabled={!mayWrite}
        onChange={(v) => {
          if (v !== (following?.id ?? '')) setAsked(v || null);
        }}
      />
      <Confirm
        open={asked !== undefined}
        onClose={() => setAsked(undefined)}
        onConfirm={() => {
          setAsked(undefined);
          onFollow(asked ?? null);
        }}
        title={
          target
            ? m.unit_dialog_apply_template({ name: target.name })
            : m.unit_dialog_leave_template({ name: following?.name ?? '' })
        }
        body={
          removed.length
            ? m.unit_dialog_template_removes({ names: LIST.format(removed) })
            : undefined
        }
        verb={target ? m.unit_dialog_apply_confirm() : m.unit_dialog_leave_confirm()}
        danger={removed.length > 0}
      />
    </li>
  );
}
