import type { Layout } from '@/api';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function LayoutBar({
  layouts,
  chosen,
  error,
  canSave,
  busy,
  onChoose,
  onSave,
  onDelete,
}: {
  layouts: Layout[];
  chosen: string;
  error: string | null;
  canSave: boolean;
  busy: boolean;
  onChoose: (id: string) => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="pointer-events-auto absolute top-3 right-3 z-30 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 rounded-md border border-border bg-card/95 p-1.5 shadow-card">
      <Select
        aria-label={m.monitoring_select_layout()}
        value={chosen}
        onChange={(e) => onChoose(e.currentTarget.value)}
        className="h-control w-40 text-body"
      >
        <option value="">{m.monitoring_select_layout()}</option>
        {layouts.map((layout) => (
          <option key={layout.id} value={layout.id}>
            {layout.name}
          </option>
        ))}
      </Select>
      <Button variant="outline" size="sm" disabled={!canSave} onClick={onSave}>
        {m.monitoring_button_save_layout()}
      </Button>
      {chosen ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={onDelete}>
          {m.monitoring_button_delete_layout()}
        </Button>
      ) : null}
      {error ? (
        <span className="max-w-64">
          <Problem error={error} />
        </span>
      ) : null}
    </div>
  );
}
