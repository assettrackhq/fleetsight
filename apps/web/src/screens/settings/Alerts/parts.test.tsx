import type { AlertAction } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { ActionRows } from './parts';

const email: AlertAction = {
  kind: 'email',
  to: { userIds: [], roles: ['owner'], groupPeople: false },
  addresses: ['ops@example.test'],
  subject: '{event} on {unit}',
  body: 'Body',
};

const LINE = 'Mail is not set up on this install, so alert emails are not sent.';

const render = (mailConfigured?: boolean) =>
  renderToStaticMarkup(
    <FlatHost.Provider value>
      <ActionRows
        action={email}
        people={[]}
        units={[]}
        pick={{ unitIds: [], groupIds: [] }}
        onChange={() => {}}
        disabled={false}
        mailConfigured={mailConfigured}
      />
    </FlatHost.Provider>,
  );

it('tells an email action when the install has no mail set up', () => {
  expect(render(false)).toContain(LINE);
});

it('leaves the mail line out while mail is set up or not yet known', () => {
  expect(render(true)).not.toContain(LINE);
  expect(render(undefined)).not.toContain(LINE);
});
