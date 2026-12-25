import type { CommandTemplate } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { me } from '@/mock/fixtures/people';
import { templateRefusal } from './templates';

const saved = (command: CommandTemplate['command'], protocol: CommandTemplate['protocol']) =>
  ({
    id: 't1',
    name: 'Saved command',
    command,
    protocol,
    profile: 'FMB tracker',
    properties: {},
  }) as CommandTemplate;
const unit = { protocol: 'teltonika', expectedProtocol: null, model: 'FMB tracker' } as Unit;

describe('unit command template eligibility', () => {
  it('allows a compatible owner-owned command', () => {
    expect(templateRefusal(me, unit, saved('output.set', 'teltonika'))).toBeNull();
  });

  it('still refuses an output command to an operator and every command to a viewer', () => {
    expect(
      templateRefusal({ ...me, role: 'operator' }, unit, saved('output.set', 'teltonika')),
    ).toBe('Your role cannot submit this command.');
    expect(templateRefusal({ ...me, role: 'viewer' }, unit, saved('reboot', 'teltonika'))).toBe(
      'Your role cannot submit this command.',
    );
  });

  it('explains a protocol revision without hiding the saved template', () => {
    expect(templateRefusal(me, { ...unit, protocol: 'jt808' }, saved('reboot', 'teltonika'))).toBe(
      'This template belongs to another device protocol.',
    );
    expect(templateRefusal(me, { ...unit, protocol: null }, saved('reboot', 'teltonika'))).toBe(
      'This template belongs to another device protocol.',
    );
  });

  it('explains a model revision without hiding the saved template', () => {
    expect(
      templateRefusal(me, { ...unit, model: 'Other tracker' }, saved('reboot', 'teltonika')),
    ).toBe('This template belongs to another device model.');
    expect(
      templateRefusal(me, { ...unit, model: 'fmb TRACKER' }, saved('reboot', 'teltonika')),
    ).toBeNull();
    expect(templateRefusal(me, { ...unit, model: '' }, saved('reboot', 'teltonika'))).toBe(
      'This template belongs to another device model.',
    );
  });
});
