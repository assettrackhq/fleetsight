import { describe, expect, it } from 'vitest';
import {
  chooseCommand,
  commandOf,
  emptyQuestion,
  paramsText,
  questionOf,
  validQuestion,
} from './draft';

// A saved question is the command handler's exact vocabulary, not a free-form transport payload.
describe('command template questions', () => {
  it('starts with a complete body that needs no parameter', () => {
    expect(commandOf(emptyQuestion())).toMatchObject({ success: true, data: { name: 'reboot' } });
    expect(validQuestion(emptyQuestion())).toBe(true);
  });

  it('checks each of the six existing command bodies and its typed parameters', () => {
    const bodies = [
      ['output.set', { index: 2, on: false }],
      ['config.get', { keys: ['ignition'] }],
      ['config.set', { values: { ignition: '1' } }],
      ['reboot', undefined],
      ['position.request', undefined],
      ['custom', { text: 'STATUS' }],
    ] as const;
    for (const [command, properties] of bodies)
      expect(
        validQuestion({
          command,
          profile: 'FMB tracker',
          protocol: 'teltonika',
          ...(properties ? { properties } : {}),
        }),
      ).toBe(true);
    expect(
      validQuestion({ command: 'output.set', profile: 'FMB tracker', protocol: 'teltonika' }),
    ).toBe(false);
    expect(
      validQuestion({
        command: 'output.set',
        profile: 'FMB tracker',
        protocol: 'teltonika',
        properties: { index: 99, on: true },
      }),
    ).toBe(false);
    expect(
      validQuestion({
        command: 'config.get',
        profile: 'JT board',
        protocol: 'jt808',
        properties: { keys: [] },
      }),
    ).toBe(false);
  });

  it('makes the displayed output defaults a complete teltonika command', () => {
    const chosen = chooseCommand(
      { command: 'reboot', protocol: 'teltonika', profile: 'FMB tracker' },
      'output.set',
    );
    expect(chosen).toEqual({
      command: 'output.set',
      protocol: 'teltonika',
      profile: 'FMB tracker',
      properties: { index: 1, on: true },
    });
    expect(commandOf(chosen)).toMatchObject({
      success: true,
      data: { name: 'output.set', properties: { index: 1, on: true } },
    });
    expect(validQuestion(chosen)).toBe(true);
  });

  it('preserves the fields read from a template into a subsequent edit', () => {
    const template = {
      id: 't1',
      name: 'Ignition check',
      command: 'config.get',
      profile: 'FMB tracker',
      protocol: 'teltonika',
      properties: { keys: ['ignition', 'movement'] },
    } as const;
    expect(questionOf(template)).toEqual({
      command: 'config.get',
      profile: 'FMB tracker',
      protocol: 'teltonika',
      properties: { keys: ['ignition', 'movement'] },
    });
    expect(paramsText(questionOf(template))).toBe('{"keys":["ignition","movement"]}');
  });
});
