import { expect, it } from 'vitest';
import { mergeShown } from '@/lib/persist';
import { placeRow, type Rows, rowsCodec, shiftRow, showRow } from './rows';

const keys = (rows: Rows) => rows.map((r) => `${r.key}:${r.on ? 1 : 0}`).join(',');

it('reads the saved order and shows a row it has not seen yet at the end', () => {
  expect(keys(rowsCodec.decode(''))).toBe('info:1,timeline:1,video:1,commands:1');
  expect(keys(rowsCodec.decode('video:0,info:1,bogus:1,info:0'))).toBe(
    'video:0,info:1,timeline:1,commands:1',
  );
  const rows = rowsCodec.decode('timeline:1,video:0,info:1');
  expect(rowsCodec.encode(rows)).toBe('timeline:1,video:0,info:1,commands:1');
});

it('hides and shows a row in its place', () => {
  const rows = rowsCodec.decode('');
  expect(keys(showRow(rows, 'timeline', false))).toBe('info:1,timeline:0,video:1,commands:1');
  expect(keys(showRow(showRow(rows, 'timeline', false), 'timeline', true))).toBe(
    'info:1,timeline:1,video:1,commands:1',
  );
});

it('places a row among the shown ones, past a hidden one, either way', () => {
  const rows = rowsCodec.decode('info:1,timeline:0,video:1');
  expect(keys(placeRow(rows, 'info', 1))).toBe('timeline:0,video:1,info:1,commands:1');
  expect(keys(placeRow(rows, 'video', 0))).toBe('video:1,info:1,timeline:0,commands:1');
  expect(keys(placeRow(rows, 'info', 9))).toBe('timeline:0,video:1,commands:1,info:1');
});

it('shifts a row by one, held inside the list', () => {
  const rows = rowsCodec.decode('');
  expect(keys(shiftRow(rows, 'info', 1))).toBe('timeline:1,info:1,video:1,commands:1');
  expect(keys(shiftRow(rows, 'info', -1))).toBe(keys(rows));
  expect(keys(shiftRow(rows, 'video', 1))).toBe('info:1,timeline:1,commands:1,video:1');
  expect(keys(shiftRow(rows, 'commands', 1))).toBe(keys(rows));
  expect(keys(shiftRow(rows, 'video', -2))).toBe('video:1,info:1,timeline:1,commands:1');
});

it('keeps a row left out of a card in its place and with its check', () => {
  for (const saved of [
    'info:1,video:1,timeline:1,commands:1',
    'info:1,video:0,timeline:1,commands:1',
  ]) {
    const all = rowsCodec.decode(saved);
    const video = saved.split(',')[1];
    const part = all.filter((r) => r.key !== 'video');
    expect(keys(mergeShown(all, part))).toBe(saved);
    expect(keys(mergeShown(all, shiftRow(part, 'timeline', -1)))).toBe(
      `timeline:1,${video},info:1,commands:1`,
    );
    expect(keys(mergeShown(all, placeRow(part, 'info', 1)))).toBe(
      `timeline:1,${video},info:1,commands:1`,
    );
    expect(keys(mergeShown(all, showRow(part, 'info', false)))).toBe(
      `info:0,${video},timeline:1,commands:1`,
    );
  }
});
