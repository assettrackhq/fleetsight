import { describe, expect, it } from 'vitest';
import { settingsShortcut } from './keys';

const press = (over: Partial<Parameters<typeof settingsShortcut>[0]> = {}) => ({
  key: ',',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});

describe('settingsShortcut', () => {
  it('opens Settings with ⌘, on a Mac and Ctrl+, elsewhere', () => {
    expect(settingsShortcut(press({ metaKey: true }), true)).toBe(true);
    expect(settingsShortcut(press({ ctrlKey: true }), false)).toBe(true);
  });

  it('does not answer the other modifier key or an extra one', () => {
    expect(settingsShortcut(press({ ctrlKey: true }), true)).toBe(false);
    expect(settingsShortcut(press({ metaKey: true }), false)).toBe(false);
    expect(settingsShortcut(press({ metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(settingsShortcut(press({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(settingsShortcut(press({ metaKey: true, shiftKey: true }), true)).toBe(false);
  });

  it('is only the comma key', () => {
    expect(settingsShortcut(press({ key: 'k', metaKey: true }), true)).toBe(false);
    expect(settingsShortcut(press(), true)).toBe(false);
  });
});
