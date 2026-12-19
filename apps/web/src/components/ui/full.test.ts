import { describe, expect, it } from 'vitest';
import { escapeShrinks } from './full';

const key = (over: Partial<Parameters<typeof escapeShrinks>[0]> = {}) => ({
  key: 'Escape',
  defaultPrevented: false,
  ...over,
});

describe('escapeShrinks', () => {
  it('shrinks a full pane even inside the Settings dialog that holds it', () => {
    const pane = {} as Element;
    const settings = { contains: (node: Element | null) => node === pane } as unknown as Element;
    expect(escapeShrinks(key(), pane, settings)).toBe(true);
  });

  it('lets a dialog or menu opened over the pane take Escape first', () => {
    const pane = {} as Element;
    const confirm = { contains: () => false } as unknown as Element;
    expect(escapeShrinks(key(), pane, confirm)).toBe(false);
  });

  it('shrinks outside any dialog and ignores other keys or a handled event', () => {
    const pane = {} as Element;
    expect(escapeShrinks(key(), pane, null)).toBe(true);
    expect(escapeShrinks(key({ key: 'a' }), pane, null)).toBe(false);
    expect(escapeShrinks(key({ defaultPrevented: true }), pane, null)).toBe(false);
  });
});
