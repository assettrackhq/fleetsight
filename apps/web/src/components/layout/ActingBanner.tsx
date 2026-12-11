// The strip a "log in as" session shows above everything: whose session it is, until when, and the
// way back. Plain core never sets `actingFor`, so the strip never shows there.
import type { ActingFor } from '@/api';
import { Button } from '@/components/ui/button';
import { clock } from '@/format';
import { m } from '@/paraglide/messages.js';

export function ActingBanner({
  name,
  acting,
  onExit,
}: {
  name: string;
  acting: ActingFor;
  onExit: () => void;
}) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 border-b border-warning bg-warning/15 px-4 py-1.5 text-body text-foreground"
    >
      <span className="min-w-0 flex-1 truncate">
        {m.shell_text_acting_as({ name, by: acting.name, until: clock(acting.until) })}
        {acting.readOnly ? ` · ${m.shell_text_acting_read_only()}` : ''}
      </span>
      <Button size="sm" variant="outline" onClick={onExit}>
        {m.shell_button_acting_exit()}
      </Button>
    </div>
  );
}
