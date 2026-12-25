import { expect, it } from 'vitest';
import { newCommandTemplate, parseTemplateQuestion } from './commandTemplates.js';

const base = {
  name: 'Switch',
  question: { command: 'output.set', protocol: 'teltonika', profile: 'FMB' },
};

it('derives complete template questions from the existing unit command union', () => {
  const complete = { ...base, question: { ...base.question, properties: { index: 4, on: false } } };
  expect(newCommandTemplate.parse(complete)).toEqual(complete);
  expect(newCommandTemplate.safeParse(base).success).toBe(false);
  expect(
    parseTemplateQuestion({ ...base.question, properties: { text: 'buried under name' } }),
  ).toMatchObject({ error: expect.any(String) });
  for (const command of ['reboot', 'position.request', 'custom', 'config.get', 'config.set'])
    expect(newCommandTemplate.shape.question.safeParse({ ...base.question, command }).success).toBe(
      ['reboot', 'position.request'].includes(command),
    );
});

it('keeps protocol validation at the transport and returns a capability error', () => {
  expect(
    newCommandTemplate.shape.question.safeParse({
      command: 'reboot',
      protocol: 'howen',
      profile: 'Recorder',
    }).success,
  ).toBe(false);
  expect(
    parseTemplateQuestion({
      ...base.question,
      properties: { index: 1, on: true },
      protocol: 'jt808',
    }),
  ).toMatchObject({ error: expect.stringContaining('not output.set') });
});
