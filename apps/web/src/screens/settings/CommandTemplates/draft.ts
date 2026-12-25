import type { CommandQuestion, CommandTemplate } from '@routly/contract';
import { COMMAND_NAMES, unitCommandBody } from '@routly/contract';
import { keysOf } from '@/screens/unit/commands/forms';
import { COMMAND_LABEL } from '@/screens/unit/commands/meta';

export type Question = CommandQuestion;
export const commandOf = (question: Question) =>
  unitCommandBody.safeParse({
    name: question.command,
    ...(question.properties === undefined ? {} : { properties: question.properties }),
  });
export const validQuestion = (question: Question) => commandOf(question).success;
export const chooseCommand = (question: Question, command: Question['command']): Question => ({
  command,
  profile: question.profile,
  protocol: question.protocol,
  ...(command === 'output.set' ? { properties: { index: 1, on: true } } : {}),
});
export const emptyQuestion = (): Question => ({
  command: 'reboot',
  protocol: 'jt808',
  profile: '',
});
export const questionOf = (
  template: Pick<CommandTemplate, 'command' | 'protocol' | 'properties' | 'profile'>,
): Question => ({
  command: template.command,
  profile: template.profile,
  ...(template.properties === undefined ? {} : { properties: template.properties }),
  protocol: template.protocol,
});
export const textOf = (question: Question) => ({
  keys: Array.isArray(question.properties?.keys)
    ? (question.properties.keys as string[]).join(', ')
    : '',
  text: typeof question.properties?.text === 'string' ? question.properties.text : '',
});
export const outputOf = (question: Question) => ({
  index: typeof question.properties?.index === 'number' ? question.properties.index : 1,
  on: question.properties?.on !== false,
});
export const valuesOf = (question: Question) => {
  const values = question.properties?.values;
  return values && typeof values === 'object'
    ? Object.entries(values as Record<string, string>)
    : [['', '']];
};
export const configGet = (keys: string): Question['properties'] | undefined => {
  const list = keysOf(keys);
  return list.length ? { keys: list } : undefined;
};
export const paramsText = (question: Question) => {
  const body = commandOf(question);
  if (!body.success) return '';
  return JSON.stringify('properties' in body.data ? body.data.properties : {});
};
export const commandLabel = (name: CommandQuestion['command']) => COMMAND_LABEL[name]();
export const commandChoices = COMMAND_NAMES.map((name) => ({ name, label: COMMAND_LABEL[name]() }));
