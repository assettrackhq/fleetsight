import { describe, expect, it } from 'vitest';
import {
  boundOf,
  entriesAfter,
  type IntervalRow,
  intervalRow,
  intervalsWire,
  numberOf,
  type PointRow,
  pastedPoints,
  pointRow,
  pointsWire,
  same,
  settledEntries,
  stableKey,
  typedOr,
} from './calibration';

const pointsOf = (rows: PointRow[]) => pointsWire(rows.map((row) => ({ row, saved: null })));
const intervalsOf = (rows: IntervalRow[]) =>
  intervalsWire(rows.map((row) => ({ row, saved: null })));

describe('pastedPoints', () => {
  it('reads two columns copied out of a spreadsheet', () => {
    expect(pastedPoints('0\t0\n10\t5.5\n')).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 5.5 },
      ],
    });
  });

  it('reads a comma CSV', () => {
    expect(pastedPoints('0,0\r\n10,5.5')).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 5.5 },
      ],
    });
  });

  it('skips a header line and takes a decimal comma under semicolons', () => {
    expect(pastedPoints('Raw;Litres\n0;0\n1,5;2,25')).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 1.5, y: 2.25 },
      ],
    });
  });

  it('takes a decimal comma under tabs', () => {
    expect(pastedPoints('1,5\t2')).toEqual({ points: [{ x: 1.5, y: 2 }] });
  });

  it('refuses a decimal comma when the comma is the delimiter, naming the line', () => {
    expect(pastedPoints('0,0\n"1,5",2')).toEqual({ line: 2 });
  });

  it('refuses a line that is not two numbers', () => {
    expect(pastedPoints('x\ty\n0\t0\n5\tfull')).toEqual({ line: 3 });
    expect(pastedPoints('0\t0\n5')).toEqual({ line: 2 });
  });

  it('names the line as pasted, blank lines counted', () => {
    expect(pastedPoints('0\t0\n\n\n5\tfull')).toEqual({ line: 4 });
  });

  it('leaves text that is one cell, or only a header, to the field', () => {
    expect(pastedPoints('12')).toBeNull();
    expect(pastedPoints('1,5')).toBeNull();
    expect(pastedPoints('Raw\tLitres')).toBeNull();
  });
});

describe('the rows on the wire', () => {
  it('sends the points both of whose cells are numbers, in the order entered', () => {
    expect(
      pointsOf([
        { x: '10', y: '5' },
        { x: '0', y: '' },
        { x: '-2', y: '0' },
      ]),
    ).toEqual([
      { x: 10, y: 5 },
      { x: -2, y: 0 },
    ]);
  });

  it('reads an empty end as open and leaves out an interval with no word', () => {
    expect(
      intervalsOf([
        { from: '', to: '0', word: ' Frozen ', tone: 'blue' },
        { from: '0', to: '', word: 'Warm', tone: 'neutral' },
        { from: '1', to: '2', word: '', tone: 'red' },
      ]),
    ).toEqual([
      { from: null, to: 0, word: 'Frozen', tone: 'blue' },
      { from: 0, to: null, word: 'Warm', tone: 'neutral' },
    ]);
  });
  it('keeps a saved point when a cell is blank or unreadable, and omits an incomplete new row', () => {
    expect(
      pointsWire([
        { row: { x: '1.x', y: '5' }, saved: { x: 0, y: 0 } },
        { row: { x: '', y: '2' }, saved: { x: 3, y: 4 } },
        { row: { x: '1.x', y: '' }, saved: null },
        { row: { x: '7', y: '8' }, saved: null },
      ]),
    ).toEqual([
      { x: 0, y: 5 },
      { x: 3, y: 2 },
      { x: 7, y: 8 },
    ]);
  });

  it('keeps a saved interval when an endpoint is unreadable or the word is blank', () => {
    const cold = { from: 0, to: 10, word: 'Cold', tone: 'red' as const };
    expect(
      intervalsWire([
        { row: { from: 'abc', to: '10', word: 'Cold', tone: 'red' }, saved: cold },
        { row: { from: '5', to: '', word: '', tone: 'blue' }, saved: cold },
        { row: { from: 'abc', to: '1', word: 'Warm', tone: 'neutral' }, saved: null },
        { row: { from: '  ', to: '0', word: 'Frozen', tone: 'blue' }, saved: null },
      ]),
    ).toEqual([
      { from: 0, to: 10, word: 'Cold', tone: 'red' },
      { from: 5, to: null, word: 'Cold', tone: 'blue' },
      { from: null, to: 0, word: 'Frozen', tone: 'blue' },
    ]);
  });
});

describe('a number as typed', () => {
  it('takes a decimal comma', () => {
    expect(numberOf('60,5')).toBe(60.5);
    expect(pointsOf([{ x: '1,5', y: '60,5' }])).toEqual([{ x: 1.5, y: 60.5 }]);
  });

  it('reads a value used when missing, keeping the saved one for anything else', () => {
    expect(typedOr('1,5', 0)).toBe(1.5);
    expect(typedOr('abc', 3)).toBe(3);
    expect(typedOr('', 3)).toBe(3);
  });

  it('keeps the saved bound for text that is not a number, and empties it for nothing', () => {
    expect(boundOf('abc', 12)).toBe(12);
    expect(boundOf('-0,5', 12)).toBe(-0.5);
    expect(boundOf(' ', 12)).toBeNull();
  });
});

describe('rows over what is saved', () => {
  it('gives a saved row back what is sent for its blank and unreadable cells only', () => {
    const points = settledEntries(
      [
        { row: { x: '', y: '1.x' }, saved: { x: 3, y: 4 } },
        { row: { x: '1,5', y: '' }, saved: { x: 0, y: 0 } },
        { row: { x: '', y: '7' }, saved: null },
      ],
      pointRow,
      pointsWire,
    );
    expect(points.map((e) => e.row)).toEqual([
      { x: '3', y: '4' },
      { x: '1,5', y: '0' },
      { x: '', y: '7' },
    ]);
    const cold = { from: 0, to: 10, word: 'Cold', tone: 'red' as const };
    const [interval] = settledEntries(
      [{ row: { from: 'abc', to: '', word: ' ', tone: 'blue' as const }, saved: cold }],
      intervalRow,
      intervalsWire,
    );
    expect(interval?.row).toEqual({ from: '0', to: '', word: 'Cold', tone: 'blue' });
  });

  it('recognises the same interval whatever order a jsonb answer names its keys in', () => {
    const saved = [{ to: 10, from: 0, tone: 'red' as const, word: 'Cold' }];
    const typed = [{ from: '0', to: '10', word: 'Cold', tone: 'red' as const }];
    expect(same(intervalsOf(typed), saved)).toBe(true);
    expect(stableKey({ from: 0, to: 10, word: 'Cold', tone: 'red' })).toBe(
      stableKey({ word: 'Cold', tone: 'red', to: 10, from: 0 }),
    );
  });

  it('keeps saved origins across a reload that changes nothing, including a just-saved row', () => {
    const cold = { from: 0, to: 10, word: 'Cold', tone: 'red' as const };
    const entries = [
      { row: { from: '0', to: '10', word: 'Cold', tone: 'red' as const }, saved: cold },
    ];
    expect(entriesAfter(entries, [cold], intervalRow, intervalsWire)).toEqual(entries);
    const warm = { from: 1, to: 2, word: 'Warm', tone: 'neutral' as const };
    const added = {
      row: { from: '1', to: '2', word: 'Warm', tone: 'neutral' as const },
      saved: null,
    };
    const after = entriesAfter([...entries, added], [cold, warm], intervalRow, intervalsWire);
    expect(after[1]?.saved).toEqual(warm);
  });
});
