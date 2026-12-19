import { afterEach, describe, expect, it, vi } from 'vitest';
import { keysFree, overlayOpen, settingsShortcut } from './keys';

const press = (over: Partial<Parameters<typeof settingsShortcut>[0]> = {}) => ({
  key: ',',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});

const target = (editable = false) => ({
  closest: () => (editable ? {} : null),
});

const overlay = (options: {
  dialog: boolean;
  contains?: (node: unknown) => boolean;
  matches?: () => boolean;
}) =>
  ({
    matches: options.matches ?? (() => options.dialog),
    contains: options.contains ?? (() => true),
  }) as unknown as Element;

const stubOverlays = (overlays: Element[]) =>
  vi.stubGlobal('document', { querySelectorAll: () => overlays });

afterEach(() => vi.unstubAllGlobals());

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

describe('keysFree', () => {
  it('lets page keys act when the event is inside the topmost open dialog', () => {
    const row = target();
    const dialog = overlay({ dialog: true, contains: (node) => node === row });
    stubOverlays([dialog]);
    expect(keysFree({ target: row } as unknown as KeyboardEvent)).toBe(true);
    expect(keysFree({ target: target(true) } as unknown as KeyboardEvent)).toBe(false);
    expect(keysFree({ target: { closest: () => null } } as unknown as KeyboardEvent)).toBe(false);
  });

  it('keeps page keys out when a menu is on top or no dialog contains the target', () => {
    const menu = overlay({ dialog: false, contains: () => true });
    stubOverlays([menu]);
    expect(keysFree({ target: target() } as unknown as KeyboardEvent)).toBe(false);

    const dialog = overlay({ dialog: true, contains: () => false });
    stubOverlays([dialog]);
    expect(keysFree({ target: target() } as unknown as KeyboardEvent)).toBe(false);
    expect(overlayOpen()).toBe(true);
  });

  it('lets page keys act with no overlay open', () => {
    stubOverlays([]);
    expect(keysFree({ target: target() } as unknown as KeyboardEvent)).toBe(true);
    expect(overlayOpen()).toBe(false);
  });
});
