// What the units picked in the table can have done to them at once.
import { type Unit, type UnitGroup, type UnitGroupPatch, useSend } from '@/api';
import { ChevronDown, Download } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { MoreMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { SelectionBar } from '@/components/ui/table/selection';
import { day } from '@/format';
import { save, toCsv } from '@/lib/csv';
import { m } from '@/paraglide/messages.js';

export function UnitsBulk({
  picked,
  groups,
  mayWrite,
  update,
  onClear,
}: {
  picked: Unit[];
  groups: UnitGroup[] | null;
  mayWrite: boolean;
  update: (id: string, patch: UnitGroupPatch) => Promise<unknown>;
  onClear: () => void;
}) {
  const { send, error } = useSend();
  const ids = picked.map((u) => u.id);

  const join = (group: UnitGroup) => {
    const before = group.unitIds;
    const after = [...new Set([...before, ...ids])];
    void send(
      () => update(group.id, { unitIds: after }),
      m.settings_receipt_added_to_group({ count: after.length - before.length, group: group.name }),
      () => void send(() => update(group.id, { unitIds: before })),
    );
  };

  const exportCsv = () => {
    const groupsOf = (id: string) =>
      (groups ?? [])
        .filter((g) => g.unitIds.includes(id))
        .map((g) => g.name)
        .join('; ');
    const lines = [
      [
        m.common_term_name(),
        m.common_term_plate(),
        m.common_term_device_id(),
        m.common_term_model(),
        m.common_term_groups(),
      ],
      ...picked.map((u) => [u.name, u.plate, u.ident, u.model, groupsOf(u.id)]),
    ];
    save(toCsv(lines), `units-${day(new Date())}.csv`, 'text/csv');
  };

  return (
    <>
      <Problem error={error} />
      <SelectionBar count={picked.length} onClear={onClear}>
        {mayWrite && groups?.length ? (
          <MoreMenu
            label={m.settings_button_add_to_group()}
            trigger={
              <Button variant="ghost" size="sm">
                {m.settings_button_add_to_group()}
                <ChevronDown className="size-3.5" />
              </Button>
            }
            items={groups.map((g) => ({
              label: g.name,
              disabled: ids.every((id) => g.unitIds.includes(id)),
              onSelect: () => join(g),
            }))}
          />
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          icon={<Download className="size-4" />}
          onClick={exportCsv}
        >
          {m.common_menu_export_csv()}
        </Button>
      </SelectionBar>
    </>
  );
}
