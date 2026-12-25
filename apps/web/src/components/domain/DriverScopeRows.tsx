// A saved personal scope, not the unit roster. Selected ids remain in the draft while a group is
// deleted: its historical reference is readable, but it no longer selects live drivers.
import { MultiSelect } from '@/components/ui/field';
import { RetryProblem } from '@/components/ui/notice';
import { RowGroup } from '@/components/ui/setting-rows';
import { useDrivers } from '@/domain/drivers';
import { m } from '@/paraglide/messages.js';

export type DriverScope = { driverIds?: string[]; driverGroupIds?: string[] };

export function DriverScopeRows({
  scope,
  onScope,
}: {
  scope: DriverScope;
  onScope: (scope: DriverScope) => void;
}) {
  const { drivers, groups, error, reload } = useDrivers();
  const selected = new Set(scope.driverGroupIds ?? []);
  const deleted = groups.filter((one) => selected.has(one.id) && one.deletedAt !== null);
  const unseen = [...selected].filter((id) => !groups.some((one) => one.id === id));
  const empty = (scope.driverIds?.length ?? 0) === 0 && selected.size === 0;
  return (
    <RowGroup title={m.reports_panel_driver_scope()}>
      <MultiSelect
        label={m.common_term_driver()}
        summary={
          !scope.driverIds?.length
            ? m.common_select_all()
            : m.common_text_selected({ count: scope.driverIds.length })
        }
        value={scope.driverIds ?? []}
        onChange={(driverIds) =>
          onScope({ ...scope, driverIds: driverIds.length ? driverIds : undefined })
        }
        options={drivers.map(({ driver }) => ({ value: driver.id, label: driver.name }))}
        clearLabel={m.common_select_all()}
        className="w-32"
      />
      <MultiSelect
        label={m.reports_field_driver_groups()}
        summary={
          !selected.size
            ? m.common_select_all()
            : selected.size === 1
              ? (groups.find((one) => selected.has(one.id))?.name ?? [...selected].join(', '))
              : m.common_text_selected({ count: selected.size })
        }
        value={scope.driverGroupIds ?? []}
        onChange={(driverGroupIds) =>
          onScope({ ...scope, driverGroupIds: driverGroupIds.length ? driverGroupIds : undefined })
        }
        options={groups
          .filter((one) => one.deletedAt === null || selected.has(one.id))
          .map((one) => ({
            value: one.id,
            label: `${one.name}${one.deletedAt ? ` (${m.reports_badge_deleted_driver_group()})` : ''}`,
          }))}
        clearLabel={m.common_select_all()}
        className="w-56"
      />
      {!empty ? (
        <p className="text-label text-muted-foreground">{m.reports_tip_driver_group_current()}</p>
      ) : null}
      <RetryProblem
        error={
          error ||
          (deleted.length > 0 || unseen.length > 0
            ? m.reports_warning_deleted_driver_group({
                groups: [...deleted.map((one) => one.name), ...unseen].join(', '),
              })
            : null)
        }
        onRetry={error ? reload : undefined}
      />
    </RowGroup>
  );
}
