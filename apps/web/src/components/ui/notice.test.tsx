import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { say } from '@/api';
import { m } from '@/paraglide/messages.js';
import { Receipt } from './notice';

afterEach(() => say(null));

it('announces an independently ended recording politely', () => {
  say(m.parts_receipt_recording_ended());
  const html = renderToStaticMarkup(<Receipt />);
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain('The recording ended on its own. Save or discard the stored footage.');
});
