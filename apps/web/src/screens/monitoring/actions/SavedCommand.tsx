// The question before a saved command goes to one unit, and what became of it. The screen holds it
// and not the unit's line: a line leaves the list when the unit changes state, and a question on
// screen, or an answer on its way, must not leave with it.
import type { CommandTemplate } from '@routly/contract';
import { useEffect, useRef } from 'react';
import { say, type Unit, useSend } from '@/api';
import { TriangleExclamationPoint } from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, carried } from '@/screens/unit/commands/meta';
import { OutputDialog } from '@/screens/unit/commands/outputs';
import { CommandCheck } from './CommandCheck';
import { runSaved } from './run';

export type Asked = {
  unit: Unit;
  template: CommandTemplate;
  /** The button it was asked from, which gets the focus back. */
  from: HTMLElement | null;
};

export function SavedCommand({
  asked: { unit, template, from },
  onClose,
}: {
  asked: Asked;
  onClose: () => void;
}) {
  const { send, busy, error } = useSend();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  /** What is said once the question is closed, when nothing on screen tells which command it was. */
  const named = (text: string) => `${template.name}, ${unit.name}: ${text}`;
  const close = () => {
    onClose();
    // After the dialog has left, since the page behind it takes no focus until then.
    requestAnimationFrame(() => from?.focus());
  };
  const confirm = async () => {
    const state = await send(async () => {
      try {
        return await runSaved(unit.id, template);
      } catch (failed) {
        // Closed meanwhile: there is no dialog left to say it in, and it was asked for.
        if (!open.current) say(named((failed as Error).message), { failed: true });
        throw failed;
      }
    });
    if (state === undefined) return false;
    const text = state === 'queued' ? m.commands_receipt_queued() : m.commands_receipt_sent();
    say(open.current ? text : named(text));
    return open.current;
  };
  const finish = async () => {
    if (await confirm()) close();
  };

  if (template.command === 'output.set')
    // An output can stop a vehicle, saved or not: it asks for the unit's name, as its page does.
    return (
      <OutputDialog
        unit={unit}
        {...(template.properties as { index: number; on: boolean })}
        commands={{ busy, error, order: confirm }}
        onClose={close}
      />
    );
  return (
    <CommandCheck
      title={m.commands_dialog_confirm({ command: template.name, name: unit.name })}
      text={COMMAND_LABEL[template.command]()}
      values={carried({ name: template.command, properties: template.properties ?? {} })}
      verb={unit.connected ? m.commands_button_send() : m.commands_button_queue()}
      busy={busy}
      error={error}
      onSend={() => void finish()}
      onClose={close}
    >
      {unit.connected ? null : (
        <p className="flex gap-2 rounded-md bg-warning/15 px-3 py-2 text-warning">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
          {m.commands_dialog_offline({ name: unit.name })}
        </p>
      )}
    </CommandCheck>
  );
}
