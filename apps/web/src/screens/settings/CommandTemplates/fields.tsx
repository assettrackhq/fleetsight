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
import { chooseCommand, outputOf, type Question } from './draft';
import { type ConfigurationRow, editableRows } from './rows';

/** Raw configuration rows remain distinct until saving; keys never identify an input element. */
export function CommandFields({
  question,
  change,
}: {
  question: Question;
  change: (q: Question) => void;
}) {
  const output = outputOf(question);
  const rows = question.draft?.values ?? editableRows(undefined);
  const nextId = rows.reduce((last, row) => Math.max(last, Number(row.id.slice(4)) + 1), 0);
  const set = (properties?: Question['properties']) =>
    change({
      command: question.command,
      profile: question.profile,
      protocol: question.protocol,
      draft: question.draft,
      ...(properties ? { properties } : {}),
    });
  const text = (keys: string) => change({ ...question, draft: { ...question.draft, keys } });
  const setRows = (values: ConfigurationRow[]) =>
    change({ ...question, draft: { ...question.draft, values } });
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
            change(chooseCommand(question, e.currentTarget.value as Question['command']))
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
                <option key={index} value={index}>
                  {index}
                </option>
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
            value={question.draft?.keys ?? ''}
            onChange={(e) => text(e.target.value)}
            className="font-mono"
          />
        </Row>
      ) : null}
      {question.command === 'config.set' ? (
        <div className="grid gap-2">
          {...rows.map((row) => (
            <div key={row.id} className="flex gap-2">
              <Input
                aria-label={m.commands_field_key()}
                value={row.key}
                onChange={(e) =>
                  setRows(
                    rows.map((one) => (one.id === row.id ? { ...one, key: e.target.value } : one)),
                  )
                }
                className="w-1/2 font-mono"
                maxLength={64}
              />
              <Input
                aria-label={m.commands_field_value()}
                value={row.value}
                onChange={(e) =>
                  setRows(
                    rows.map((one) =>
                      one.id === row.id ? { ...one, value: e.target.value } : one,
                    ),
                  )
                }
                className="flex-1 font-mono"
                maxLength={256}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={m.common_button_remove()}
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((one) => one.id !== row.id))}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => setRows([...rows, { id: `row-${nextId}`, key: '', value: '' }])}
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
            value={typeof question.properties?.text === 'string' ? question.properties.text : ''}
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
