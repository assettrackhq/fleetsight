import { describe, expect, it } from 'vitest';
import { addChoices, draftOf } from './add';
import { afterCreate, afterDetach, onceEach, renamed } from './panel-state';

const choice = addChoices([]).find((c) => c.type === 'custom');
if (!choice) throw new Error('no custom sensor choice');
const draft = draftOf(choice);

describe('afterCreate', () => {
  it('opens the made sensor only while the draft that made it is still open', () => {
    const open = { draft, n: 7 };
    expect(afterCreate(open, 7, 'made')).toEqual({ id: 'made' });
    expect(afterCreate(null, 7, 'made')).toBeNull();
    expect(afterCreate({ id: 'a' }, 7, 'made')).toEqual({ id: 'a' });
    expect(afterCreate({ draft, n: 8 }, 7, 'made')).toEqual({ draft, n: 8 });
  });
});

describe('afterDetach', () => {
  it('follows the copy only while the detached sensor is still the open one', () => {
    expect(afterDetach({ id: 'old' }, 'old', 'copy')).toEqual({ id: 'copy' });
    expect(afterDetach({ id: 'other' }, 'old', 'copy')).toEqual({ id: 'other' });
    expect(afterDetach(null, 'old', 'copy')).toBeNull();
    expect(afterDetach({ draft, n: 1 }, 'old', 'copy')).toEqual({ draft, n: 1 });
  });
});

describe('renamed', () => {
  it('shows the trimmed name at once and keeps it when the server accepts it', async () => {
    const calls: { name: string }[] = [];
    const shown: string[] = [];
    await renamed(
      ' B ',
      'A',
      async (change) => {
        calls.push(change);
        return true;
      },
      (name) => shown.push(name),
    );
    expect(shown).toEqual(['B']);
    expect(calls).toEqual([{ name: 'B' }]);
  });

  it('puts the saved name back when refused, blank or unchanged', async () => {
    const calls: { name: string }[] = [];
    const shown: string[] = [];
    const patch = async (change: { name: string }) => {
      calls.push(change);
      return false;
    };
    const show = (name: string) => shown.push(name);
    await renamed(' B ', 'A', patch, show);
    renamed('   ', 'A', patch, show);
    renamed(' A ', 'A', patch, show);
    expect(shown).toEqual(['B', 'A', 'A', 'A']);
    expect(calls).toEqual([{ name: 'B' }]);
  });
});

describe('onceEach', () => {
  it('runs one call per key while held, then again once answered', async () => {
    const calls: string[] = [];
    const answers = new Map<string, (value: string) => void>();
    const once = onceEach(
      (key: string) =>
        new Promise<string>((answer) => {
          calls.push(key);
          answers.set(key, answer);
        }),
    );
    const first = once('a');
    const again = once('a');
    const other = once('b');
    expect(again).toBe(first);
    expect(calls).toEqual(['a', 'b']);
    answers.get('a')?.('one');
    answers.get('b')?.('two');
    await expect(first).resolves.toBe('one');
    await expect(other).resolves.toBe('two');
    const later = once('a');
    expect(later).not.toBe(first);
    expect(calls).toEqual(['a', 'b', 'a']);
    answers.get('a')?.('three');
    await expect(later).resolves.toBe('three');
  });
});
