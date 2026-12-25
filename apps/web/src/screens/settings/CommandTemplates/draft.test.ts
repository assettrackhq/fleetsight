import { describe, expect, it } from 'vitest';
import { chooseCommand, emptyQuestion, questionOf, requestQuestion, validQuestion } from './draft';

const profile = {
  command: 'config.set' as const,
  profile: 'Device',
  protocol: 'teltonika' as const,
};

// Character by character raw text is not collapsed into the saved object until save.
describe('command template questions', () => {
  it('keeps every command shape, including void and custom commands', () => {
    expect(validQuestion(emptyQuestion())).toBe(true);
    const chosen = chooseCommand({ ...emptyQuestion(), protocol: 'teltonika' }, 'output.set');
    expect(requestQuestion(chosen)).toEqual({
      command: 'output.set',
      protocol: 'teltonika',
      profile: '',
      properties: { index: 1, on: true },
    });
    for (const [command, properties] of [
      ['config.get', { keys: ['ignition'] }],
      ['config.set', { values: { ignition: '1' } }],
      ['reboot', {}],
      ['position.request', {}],
      ['custom', { text: 'STATUS' }],
    ] as const)
      expect(validQuestion({ ...profile, command, properties })).toBe(true);
    expect(validQuestion({ ...profile, command: 'output.set', properties: undefined })).toBe(false);
    expect(validQuestion({ ...profile, command: 'not-command' as never })).toBe(false);
  });

  it('retains commas, spaces, duplicates, empty rows and focusable numeric identities', () => {
    const keys: string[] = [];
    let question = { ...profile, command: 'config.get' as const, draft: { keys: '' } };
    for (const key of ['ign', 'ign,', 'ign, ', 'ign, movement', 'ign, movement, ign']) {
      question = { ...question, draft: { keys: key } };
      keys.push(key);
      expect(requestQuestion(question).properties).toEqual({
        keys: key
          .trim()
          .split(/[\s,;]+/)
          .filter(Boolean),
      });
    }
    expect(keys).toHaveLength(5);
    expect(validQuestion(question)).toBe(false);
    expect(requestQuestion({ ...question, draft: { keys: '' } }).properties).toBeUndefined();
    const first = { id: 'row-0', key: 'ignition', value: '1, comma, semicolon; ' };
    const second = { id: 'row-1', key: 'ignition', value: 'duplicate retained' };
    const empty = { id: 'row-2', key: '', value: '' };
    const withDuplicates = { ...profile, draft: { values: [first, second, empty] } };
    expect(withDuplicates.draft.values).toEqual([first, second, empty]);
    expect(validQuestion(withDuplicates)).toBe(false);
    expect(validQuestion({ ...profile, draft: { values: [empty] } })).toBe(false);
    expect(requestQuestion({ ...profile, draft: { values: [first] } })).toEqual({
      ...profile,
      properties: { values: { ignition: first.value } },
    });
  });

  it('seeds raw rows from a loaded template without transforming its saved values', () => {
    expect(
      questionOf({
        command: 'config.set',
        profile: 'Device',
        protocol: 'teltonika',
        properties: { values: { text: '1, 2; 3' } },
      }),
    ).toMatchObject({
      properties: { values: { text: '1, 2; 3' } },
      draft: { values: [{ id: 'row-0', key: 'text', value: '1, 2; 3' }] },
    });
  });
});
