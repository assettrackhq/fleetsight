import { describe, expect, it } from 'vitest';
import { intervalsOf, pastedPoints, pointsOf } from './calibration';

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
});
