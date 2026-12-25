import {
  COMMAND_NAMES,
  COMMANDS_BY_PROTOCOL,
  OUTPUT_COUNT,
  SUPPORTED_PROTOCOLS,
} from '@routly/contract';
import { Plus, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Select } from '@/components/ui/field/select';
import { Input, Textarea } from '@/components/ui/field/text';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL } from '@/screens/unit/commands/meta';
import { outputOf, type Question, textOf, valuesOf } from './draft';

/** The same six commands and typed parameters as a unit, never an arbitrary request payload. */
export function CommandFields({
  question,
  change,
}: {
  question: Question;
  change: (q: Question) => void;
}) {
  const text = textOf(question);
  const output = outputOf(question);
  const pairs = valuesOf(question) as [string, string][];
  const set = (properties?: Question['properties']) =>
    change({
      command: question.command,
      profile: question.profile,
      protocol: question.protocol,
      ...(properties ? { properties } : {}),
    });
  const setPair = (i: number, at: 0 | 1, value: string) => {
    const next = pairs.map((pair, j) =>
      j === i ? ((at === 0 ? [value, pair[1]] : [pair[0], value]) as [string, string]) : pair,
    );
    set({
      values: Object.fromEntries(
        next.filter(([key]) => key.trim()).map(([key, value]) => [key.trim(), value]),
      ),
    });
  };
  return (
    <div className="grid gap-3">
      <Row label={m.settings_command_field_profile()}>
        <Input
          aria-label={m.settings_command_field_profile()}
          value={question.profile}
          onChange={(e) => change({ ...question, profile: e.target.value })}
          required
          maxLength={120}
        />
      </Row>
      <Row label={m.settings_command_select_command()}>
        <Select
          value={question.command}
          onChange={(e) =>
            change({
              command: e.currentTarget.value as Question['command'],
              profile: question.profile,
              protocol: question.protocol,
            })
          }
        >
          {COMMAND_NAMES.filter((name) =>
            COMMANDS_BY_PROTOCOL[question.protocol].includes(name),
          ).map((name) => (
            <option key={name} value={name}>
              {COMMAND_LABEL[name]()}
            </option>
          ))}
        </Select>
      </Row>
      <Row label={m.settings_command_term_protocol()}>
        <Select
          value={question.protocol}
          onChange={(e) =>
            change({ ...question, protocol: e.currentTarget.value as Question['protocol'] })
          }
        >
          {SUPPORTED_PROTOCOLS.map((protocol) => (
            <option key={protocol} value={protocol}>
              {protocol}
            </option>
          ))}
        </Select>
      </Row>
      {question.command === 'output.set' ? (
        <>
          <Row label={m.settings_command_field_output()}>
            <Select
              value={String(output.index)}
              onChange={(e) => set({ index: Number(e.currentTarget.value), on: output.on })}
            >
              {Array.from({ length: OUTPUT_COUNT }, (_, i) => i + 1).map((index) => (
                <option key={index}>{index}</option>
              ))}
            </Select>
          </Row>
          <Row label={m.settings_command_select_target()}>
            <Select
              value={String(output.on)}
              onChange={(e) => set({ index: output.index, on: e.currentTarget.value === 'true' })}
            >
              <option value="true">{m.settings_command_term_yes({ index: output.index })}</option>
              <option value="false">{m.settings_command_term_no({ index: output.index })}</option>
            </Select>
          </Row>
        </>
      ) : null}
      {question.command === 'config.get' ? (
        <Row label={m.commands_field_keys()}>
          <Input
            aria-label={m.commands_field_keys()}
            value={text.keys}
            onChange={(e) =>
              set(
                e.target.value.trim()
                  ? { keys: e.target.value.split(/[\s,;]+/).filter(Boolean) }
                  : undefined,
              )
            }
            className="font-mono"
          />
        </Row>
      ) : null}
      {question.command === 'config.set' ? (
        <div className="grid gap-2">
          {pairs.map(([key, value], i) => (
            <div key={`configuration-${key || 'new'}`} className="flex gap-2">
              <Input
                aria-label={m.commands_field_key()}
                value={key}
                onChange={(e) => setPair(i, 0, e.target.value)}
                className="w-1/2 font-mono"
              />
              <Input
                aria-label={m.commands_field_value()}
                value={value}
                onChange={(e) => setPair(i, 1, e.target.value)}
                className="flex-1 font-mono"
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={m.common_button_remove()}
                disabled={pairs.length === 1}
                onClick={() => set({ values: Object.fromEntries(pairs.filter((_, j) => j !== i)) })}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => set({ values: { ...Object.fromEntries(pairs), '': '' } })}
          >
            <Plus className="size-4" />
            {m.commands_button_add_value()}
          </Button>
        </div>
      ) : null}
      {question.command === 'custom' ? (
        <Row label={m.commands_field_text()}>
          <Textarea
            aria-label={m.commands_field_text()}
            value={text.text}
            onChange={(e) => set(e.target.value ? { text: e.target.value } : undefined)}
            maxLength={512}
            spellCheck={false}
            className="font-mono"
          />
        </Row>
      ) : null}
    </div>
  );
}
