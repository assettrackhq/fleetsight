import type { CommandQuestion, CommandTemplate } from '@routly/contract';
import { type COMMAND_NAMES, unitCommandBody } from '@routly/contract';
import { type ConfigurationRow, draftValues, editableRows, type QuestionDraft } from './rows';

export type Question = {
  command: (typeof COMMAND_NAMES)[number];
  protocol: CommandQuestion['protocol'];
  profile: string;
  properties?: Record<string, unknown>;
  /** Transient, raw configuration inputs. Never sent as part of the saved question. */
  draft?: QuestionDraft;
};

export const emptyQuestion = (): Question => ({
  command: 'reboot',
  protocol: 'jt808',
  profile: '',
});

export const draftRows = (
  question: { keys?: string; values?: ConfigurationRow[] } = {},
): Pick<Question, 'properties' | 'draft'> => {
  if (question.keys !== undefined) {
    return {
      properties: { keys: question.keys.split(/[\s,;]+/).filter(Boolean) },
      draft: { keys: question.keys },
    };
  }
  if (question.values) {
    return {
      properties: { values: draftValues(question.values) },
      draft: { values: question.values },
    };
  }
  return { draft: { keys: '', values: editableRows(undefined) } };
};

export function chooseCommand(question: Question, command: Question['command']): Question {
  const chosen: Question = {
    command,
    protocol: question.protocol,
    profile: question.profile,
    ...draftRows(),
  };
  // The unit form represents a void Teltonika command with an explicit empty properties object.
  if (
    ['reboot', 'position.request', 'custom'].includes(command) &&
    question.protocol === 'teltonika'
  )
    chosen.properties = {};
  if (command === 'output.set') chosen.properties = { index: 1, on: true };
  return chosen;
}

export const questionOf = (
  template: Pick<CommandTemplate, 'command' | 'protocol' | 'properties' | 'profile'>,
): Question => {
  const values = template.properties?.values as Record<string, string> | undefined;
  const keys = template.properties?.keys as string[] | undefined;
  return {
    command: template.command,
    protocol: template.protocol,
    profile: template.profile,
    properties: template.properties ?? {},
    ...(keys || values
      ? draftRows({
          ...(keys ? { keys: keys.join(', ') } : {}),
          ...(values ? { values: editableRows(values) } : {}),
        })
      : {}),
  };
};

export const outputOf = (question: Question) => {
  const properties = question.properties;
  if (typeof properties?.index === 'number' && typeof properties.on === 'boolean')
    return properties as { index: number; on: boolean };
  return { index: 1, on: true };
};

/** Parse raw configuration rows only at validation/save, never on a keystroke. */
export function requestQuestion(question: Question): Omit<Question, 'draft'> {
  let properties = question.properties;
  if (question.draft && question.command === 'config.get') {
    const keys = question.draft.keys ?? '';
    const parsed = keys.split(/[\s,;]+/).filter(Boolean);
    properties = parsed.length ? { keys: parsed } : undefined;
  } else if (question.draft && question.command === 'config.set') {
    const values = draftValues(question.draft.values ?? []);
    properties = Object.keys(values).length ? { values } : undefined;
  }
  return {
    command: question.command,
    protocol: question.protocol,
    profile: question.profile,
    ...(properties ? { properties } : {}),
  };
}

export function validQuestion(question: Question): boolean {
  if (question.draft && question.command === 'config.get') {
    const keys = (question.draft.keys ?? '')
      .trim()
      .split(/[\s,;]+/)
      .filter(Boolean);
    if (new Set(keys).size !== keys.length) return false;
  }
  if (question.draft && question.command === 'config.set') {
    const rows = question.draft.values ?? [];
    if (rows.some((row) => !row.key.trim())) return false;
    const keys = rows.map((row) => row.key.trim());
    if (new Set(keys).size !== keys.length) return false;
  }
  const body = requestQuestion(question);
  return unitCommandBody.safeParse({
    name: body.command,
    ...(body.properties ? { properties: body.properties } : {}),
  } as unknown).success;
}
