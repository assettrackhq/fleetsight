// Every command but the outputs, one row each: what it does, and the one button that sends it or
// says why it cannot. A command with parameters opens its form; a reboot asks first.
import { useId, useState } from 'react';
import type { CommandName, Me, Unit } from '@/api';
import { type Icon, ListChecks, MapPin, RotateCcw, ScrollText, Sliders } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { Confirm } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { CommandForm, type FormName } from './forms';
import { COMMAND_LABEL, refusal } from './meta';
import type { Commands } from './send';

type Listed = Exclude<CommandName, 'output.set' | 'device.message'>;

const ROWS: { name: Listed; icon: Icon; text: () => string }[] = [
  { name: 'position.request', icon: MapPin, text: m.commands_text_position_request },
  { name: 'reboot', icon: RotateCcw, text: m.commands_text_reboot },
  { name: 'config.get', icon: ListChecks, text: m.commands_text_config_get },
  { name: 'config.set', icon: Sliders, text: m.commands_text_config_set },
  { name: 'custom', icon: ScrollText, text: m.commands_text_custom },
];

export function ActionsCard({ unit, me, commands }: { unit: Unit; me: Me; commands: Commands }) {
  const [form, setForm] = useState<FormName | null>(null);
  const [rebooting, setRebooting] = useState(false);
  const hint = useId();
  const verb = unit.connected ? m.commands_button_send() : m.commands_button_queue();

  const start = (name: Listed) => {
    commands.clear();
    if (name === 'position.request') commands.order({ name });
    else if (name === 'reboot') setRebooting(true);
    else setForm(name);
  };
  const closeForm = () => {
    commands.clear();
    setForm(null);
  };
  const closeReboot = () => {
    commands.clear();
    setRebooting(false);
  };

  return (
    <Card>
      <CardHead title={m.commands_panel_send()} />
      <ul className="divide-y divide-border">
        {ROWS.map((row) => {
          const why = refusal(me, unit, row.name);
          const whyId = `${hint}-${row.name}`;
          return (
            <li key={row.name} className="flex items-center gap-3 px-4 py-2.5">
              <row.icon className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-body font-medium">{COMMAND_LABEL[row.name]()}</p>
                <p className="text-label text-muted-foreground">{row.text()}</p>
              </div>
              {why ? (
                <span id={whyId} className="sr-only">
                  {why}
                </span>
              ) : null}
              <span title={why ?? undefined}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={why !== null || commands.busy}
                  aria-label={m.commands_button_order_label({
                    command: COMMAND_LABEL[row.name](),
                    verb,
                  })}
                  aria-describedby={why ? whyId : undefined}
                  onClick={() => start(row.name)}
                >
                  {verb}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {form ? <CommandForm name={form} commands={commands} onClose={closeForm} /> : null}
      <Confirm
        open={rebooting}
        onClose={closeReboot}
        onConfirm={async () => {
          await commands.order({ name: 'reboot' });
          // Closing on a refusal puts the error on the card, where it stays visible.
          setRebooting(false);
        }}
        title={m.commands_dialog_confirm({ command: COMMAND_LABEL.reboot(), name: unit.name })}
        body={m.commands_text_reboot()}
        verb={verb}
        busy={commands.busy}
      />
    </Card>
  );
}
