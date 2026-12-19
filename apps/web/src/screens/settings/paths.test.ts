import { describe, expect, it } from 'vitest';
import { isFromList, markFromList, templateIdOf, templateListHref, templatePath } from './paths';

describe('template editor paths', () => {
  it('puts an item and a new item one segment under the list', () => {
    expect(templatePath('alerts', 'a1')).toBe('/settings/templates/alerts/a1');
    expect(templatePath('sensors', 'new')).toBe('/settings/templates/sensors/new');
    expect(templatePath('sensors', 'a/b')).toBe('/settings/templates/sensors/a%2Fb');
  });

  it('reads the item segment back, and nothing on the list or another section', () => {
    expect(templateIdOf('/settings/templates/alerts/a1', 'alerts')).toBe('a1');
    expect(templateIdOf('/settings/templates/alerts/new/', 'alerts')).toBe('new');
    expect(templateIdOf('/settings/templates/sensors/a%2Fb', 'sensors')).toBe('a/b');
    expect(templateIdOf('/settings/templates/alerts', 'alerts')).toBeNull();
    expect(templateIdOf('/settings/templates/alerts/a/b', 'alerts')).toBeNull();
    expect(templateIdOf('/settings/templates/alerts/a1', 'sensors')).toBeNull();
    expect(templateIdOf('/settings/general', 'alerts')).toBeNull();
  });

  it('keeps the list search after the section address', () => {
    expect(templateListHref('sensors', '?q=van')).toBe('/settings/templates/sensors?q=van');
  });

  it('marks an item opened from its list and keeps the background it carried', () => {
    const background = { pathname: '/events', search: '', hash: '', state: null };
    const marked = markFromList({ backgroundLocation: background });
    expect(isFromList(marked)).toBe(true);
    expect(marked.backgroundLocation).toEqual(background);
    expect(isFromList({ backgroundLocation: background })).toBe(false);
    expect(isFromList(null)).toBe(false);
  });
});
