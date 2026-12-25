import { COMMAND_NAMES, COMMANDS_BY_PROTOCOL } from '@routly/contract';
import { expect, test } from 'vitest';
import type { Me, Unit, UnitCommand } from '@/api';
import { m } from '@/paraglide/messages.js';
import { keysOf } from './forms';
import { COMMAND_LABEL, carried, offered, refusal, replyOf } from './meta';

const unit = (protocol: Unit['protocol']) => ({ protocol }) as Unit;
const me = (role: Me['role']) => ({ role }) as Me;

test('a JT/T 808 camera is offered only what its protocol takes', () => {
  expect(refusal(me('owner'), unit('jt808'), 'reboot')).toBeNull();
  expect(refusal(me('owner'), unit('jt808'), 'output.set')).toBe(m.commands_tip_unsupported());
  expect(refusal(me('owner'), unit(null), 'output.set')).toBeNull();
});

test('a Streamax N9M recorder takes no command', () => {
  expect(refusal(me('owner'), unit('n9m'), 'reboot')).toBe(m.commands_tip_unsupported());
  expect(refusal(me('owner'), unit('n9m'), 'position.request')).toBe(m.commands_tip_unsupported());
});

test('an operator may reboot but not switch an output, and the hint says who may', () => {
  expect(refusal(me('operator'), unit('teltonika'), 'reboot')).toBeNull();
  const why = refusal(me('operator'), unit('teltonika'), 'output.set');
  const viewer = refusal(me('viewer'), unit('teltonika'), 'reboot');
  expect(why).toBe(m.commands_tip_owner_only());
  expect(viewer).toBe(m.commands_tip_not_allowed());
});

test('a history row names what the command carried', () => {
  const row = (name: UnitCommand['name'], properties: Record<string, unknown>) =>
    ({ name, properties }) as UnitCommand;
  expect(carried(row('config.set', { values: { '2001': 'apn', '2002': '' } }))).toBe(
    '2001=apn, 2002=',
  );
  expect(carried(row('config.get', { keys: ['2001', '2002'] }))).toBe('2001, 2002');
  expect(carried(row('reboot', {}))).toBe('');
});

test('parameter ids are read the way a manual is pasted', () => {
  expect(keysOf(' 2001, 2002;2003\n2001 ')).toEqual(['2001', '2002', '2003']);
  expect(keysOf(' , ')).toEqual([]);
});

test('a history reply shows the answer or the error, and paints only a failure red', () => {
  const row = (reply: string | null, error: string | null) => ({ reply, error }) as UnitCommand;
  expect(replyOf(row('', 'timeout'))).toEqual({ text: 'timeout', failed: true });
  expect(replyOf(row('ok', 'timeout'))).toEqual({ text: 'ok', failed: false });
  expect(replyOf(row('', ''))).toBeNull();
  expect(replyOf(row(null, null))).toBeNull();
});

test('internally dispatched driver text is labelled but never composed by hand', () => {
  expect(COMMAND_LABEL['device.message']()).toBe(m.commands_term_driver_message());
  for (const commands of Object.values(COMMANDS_BY_PROTOCOL))
    expect(commands).not.toContain('device.message');
  expect(offered(unit(null))).not.toContain('device.message');
  expect(offered(unit('jt808'))).not.toContain('device.message');
  expect(COMMAND_NAMES).toContain('device.message');
});
