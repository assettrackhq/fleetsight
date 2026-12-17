// A template not made yet: its name, and the unit whose own sensors it starts from, or none.

import type { SensorTemplateBody } from '@fleetsight/contract';
import { useState } from 'react';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Panel, TitleInput } from '@/components/ui/panel';
import { PickRow, RowGroup } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export function NewTemplatePanel({
  units,
  busy,
  onClose,
  onCreate,
}: {
  units: { id: string; name: string }[];
  busy: boolean;
  onClose: () => void;
  onCreate: (body: SensorTemplateBody) => void;
}) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const add = () => {
    if (!busy && name.trim()) onCreate({ name: name.trim(), ...(from ? { fromUnit: from } : {}) });
  };
  return (
    <Panel
      title={
        <TitleInput
          value={name}
          placeholder={m.settings_button_new_template()}
          autoFocus
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
      }
      foldable={false}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !name.trim()} onClick={add}>
            {m.common_button_add()}
          </Button>
        </div>
      }
    >
      <RowGroup title={m.common_term_sensors()}>
        <PickRow
          icon={VehicleFront}
          label={m.settings_field_from_unit()}
          value={from}
          options={[
            { value: '', label: m.common_badge_none() },
            ...units.map((u) => ({
              value: u.id,
              label: u.name,
              icon: <UnitVehicle id={u.id} size={16} />,
            })),
          ]}
          onChange={setFrom}
        />
      </RowGroup>
    </Panel>
  );
}
