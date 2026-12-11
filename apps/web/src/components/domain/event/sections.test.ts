import { describe, expect, it } from 'vitest';
import { sectionsCodec } from './sections';

describe('sectionsCodec', () => {
  it('shows every section in the default order when nothing is saved', () => {
    expect(sectionsCodec.decode('')).toEqual([
      { key: 'video', on: true },
      { key: 'sensors', on: true },
      { key: 'activity', on: true },
    ]);
  });

  it('keeps the saved order and what is off, drops unknown or repeated keys, appends new ones', () => {
    expect(sectionsCodec.decode('activity:0,messages:1,video:1,activity:1')).toEqual([
      { key: 'activity', on: false },
      { key: 'video', on: true },
      { key: 'sensors', on: true },
    ]);
  });

  it('drops the events section a browser saved before it was taken out', () => {
    expect(sectionsCodec.decode('events:1,sensors:0,video:1,activity:1')).toEqual([
      { key: 'sensors', on: false },
      { key: 'video', on: true },
      { key: 'activity', on: true },
    ]);
  });

  it('reads back what it writes', () => {
    const list = sectionsCodec.decode('activity:1,sensors:0');
    expect(sectionsCodec.decode(sectionsCodec.encode(list))).toEqual(list);
  });
});
