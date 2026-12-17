import { describe, expect, it } from 'vitest';
import { insertAt, litIndex, suggest, wordAt } from './formula';

const PARAMS = ['door.lock.status', 'engine.ignition.status', 'fuel.volume', 'gsm.signal.level'];
const NAMES = ['Fuel', 'Ignition', 'Door'];

describe('the word at the caret', () => {
  it('is the run of name characters before it, and the rest of that word after it', () => {
    expect(wordAt('fuel.vo * 2', 7)).toEqual({ start: 0, end: 7, query: 'fuel.vo' });
    expect(wordAt('a + door.lo', 11)).toEqual({ start: 4, end: 11, query: 'door.lo' });
    expect(wordAt('door.lock', 4)).toEqual({ start: 0, end: 9, query: 'door' });
  });
  it('is a sensor reference from its $[ to its ], once one is opened', () => {
    expect(wordAt('1 + $[Fu', 8)).toEqual({ start: 4, end: 8, query: '$[Fu' });
    expect(wordAt('$[Fu] + 1', 4)).toEqual({ start: 0, end: 5, query: '$[Fu' });
  });
  it('is nothing after an operator or a space', () => {
    expect(wordAt('a + ', 4)).toBeNull();
    expect(wordAt('', 0)).toBeNull();
  });
});

describe('what a word suggests', () => {
  it('matches parameters and other sensors, ignoring case', () => {
    expect(suggest('FUEL', PARAMS, NAMES)).toEqual(['fuel.volume', '$[Fuel]']);
    expect(suggest('status', PARAMS, NAMES)).toEqual([
      'door.lock.status',
      'engine.ignition.status',
    ]);
  });
  it('offers only sensors once a reference is opened', () => {
    expect(suggest('$[i', PARAMS, NAMES)).toEqual(['$[Ignition]']);
    expect(suggest('$[', PARAMS, NAMES)).toEqual(['$[Fuel]', '$[Ignition]', '$[Door]']);
  });
  it('offers nothing for a word already complete, or for no word', () => {
    expect(suggest('fuel.volume', PARAMS, NAMES)).toEqual([]);
    expect(suggest('', PARAMS, NAMES)).toEqual([]);
  });
});

describe('choosing a suggestion', () => {
  it('replaces the word and puts the caret after it', () => {
    const text = 'fuel.vo * 2';
    const word = wordAt(text, 7);
    expect(word && insertAt(text, word, 'fuel.volume')).toEqual({
      text: 'fuel.volume * 2',
      caret: 11,
    });
  });
  it('replaces the whole word when the caret was inside it', () => {
    const text = 'x + door.lo + y';
    const word = wordAt(text, 8);
    expect(word && insertAt(text, word, 'door.lock.status')).toEqual({
      text: 'x + door.lock.status + y',
      caret: 20,
    });
  });
  it('closes a sensor reference once', () => {
    const text = '$[Ig] * 2';
    const word = wordAt(text, 4);
    expect(word && insertAt(text, word, '$[Ignition]')).toEqual({
      text: '$[Ignition] * 2',
      caret: 11,
    });
  });

  it('clamps the highlighted choice when the list shrinks or is empty', () => {
    expect(litIndex(3, 2)).toBe(2);
    expect(litIndex(1, 2)).toBe(0);
    expect(litIndex(0, 2)).toBe(0);
  });
});
