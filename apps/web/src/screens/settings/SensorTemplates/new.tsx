// A template not made yet: its name, the unit whose own sensors it starts from, and its Sensors
// group. The first kept name creates it, or picking a unit or adding a sensor after typing one.

import type { SensorTemplate, SensorTemplateBody } from '@fleetsight/contract';
import { type FocusEvent, useEffect, useRef, useState } from 'react';
import { api, useSend } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Plus, Tag, VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Panel, PaneSection } from '@/components/ui/panel';
import { FieldRow, PickRow, SectionRows } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export type CreateTrigger = 'name' | 'from' | 'add';

const PATH = '/sensor-templates';

export function NewTemplatePanel({
  units,
  onClose,
  onCreated,
  flat = false,
}: {
  units: { id: string; name: string }[];
  onClose: () => void;
  onCreated: (template: SensorTemplate, trigger: CreateTrigger) => void;
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
}) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const nameRef = useRef('');
  const creating = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  // A click on From unit or Add sensor is theirs to create with, not the name field's blur.
  const actionPointer = useRef(false);
  // A pointer down on Back, close or the backdrop leaves the editor without keeping the name.
  const leaving = useRef(false);
  const { send, busy, error, clear } = useSend();
  const named = name.trim().length > 0;

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      leaving.current = target !== null && !(bodyRef.current?.contains(target) ?? false);
    };
    const up = () => {
      leaving.current = false;
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, []);

  const create = async (trigger: CreateTrigger, fromUnit = '') => {
    const kept = nameRef.current.trim();
    if (!kept || creating.current) return;
    creating.current = true;
    const body: SensorTemplateBody = { name: kept, ...(fromUnit ? { fromUnit } : {}) };
    const made = await send(() => api.post<SensorTemplate>(PATH, body));
    if (!made) {
      creating.current = false;
      return;
    }
    onCreated(made, trigger);
  };

  const nameLeft = (e: FocusEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return;
    if (leaving.current) return;
    const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
    // A way out of the editor (Back, close, another section) makes nothing.
    if (to && !bodyRef.current?.contains(to)) return;
    const action = to && actionsRef.current?.contains(to);
    if (action && actionPointer.current) return;
    void create('name');
  };

  return (
    <Panel
      title={m.settings_button_new_template()}
      foldable={false}
      onBack={flat ? onClose : undefined}
      onClose={onClose}
      flat={flat}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only hears the Name field leave to keep a new template */}
      <div ref={bodyRef} onBlur={nameLeft}>
        <PaneSection>
          <SectionRows>
            <FieldRow
              icon={Tag}
              label={m.common_term_name()}
              placeholder={m.common_term_name()}
              value={name}
              autoFocus
              blank
              onInput={(text) => {
                setName(text);
                nameRef.current = text;
                if (error) clear();
              }}
              onCommit={() => true}
              onEnter={() => void create('name')}
            />
          </SectionRows>
          {!named ? (
            <p
              className={
                flat
                  ? 'pb-2 text-label text-muted-foreground'
                  : 'px-4 pb-2 text-label text-muted-foreground'
              }
            >
              {m.settings_text_template_name_first()}
            </p>
          ) : null}
          {error ? (
            <div className={flat ? 'pb-2' : 'px-4 pb-2'}>
              <Problem error={error} />
            </div>
          ) : null}
        </PaneSection>
        <div
          ref={actionsRef}
          onPointerDown={() => {
            actionPointer.current = true;
          }}
          onPointerUp={() => {
            actionPointer.current = false;
          }}
        >
          <PaneSection>
            <SectionRows>
              <PickRow
                icon={VehicleFront}
                label={m.settings_field_from_unit()}
                value={from}
                disabled={!named || busy}
                options={[
                  { value: '', label: m.common_badge_none() },
                  ...units.map((u) => ({
                    value: u.id,
                    label: u.name,
                    icon: <UnitVehicle id={u.id} size={16} />,
                  })),
                ]}
                onChange={(next) => {
                  setFrom(next);
                  void create('from', next);
                }}
              />
            </SectionRows>
          </PaneSection>
          <PaneSection title={m.common_term_sensors()}>
            <SectionRows>
              <ul className="grid grid-cols-1" />
            </SectionRows>
            <div className={flat ? 'pb-3' : 'px-4 pb-3'}>
              <Button
                variant="outline"
                size="sm"
                disabled={!named || busy}
                onClick={() => void create('add')}
              >
                <Plus className="size-4" />
                {m.unit_button_add_sensor()}
              </Button>
            </div>
          </PaneSection>
        </div>
      </div>
    </Panel>
  );
}
