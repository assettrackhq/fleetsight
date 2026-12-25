import { act, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, loading: false, reload: () => {} }),
}));

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

import { AlertActions } from './actions';
import { AddMenu } from './add-menu';
import { blank } from './draft';
import { AlertPanel } from './panel';
import { PartPanel } from './parts';
import { RecipientRows } from './rows';

const saved = vi.fn();

function InteractivePanel() {
  const [edit, setEdit] = useState(blank());
  return (
    <MemoryRouter>
      <FlatHost.Provider value>
        <AlertPanel
          edit={edit}
          people={[]}
          units={[]}
          groups={[]}
          eventTypes={[]}
          mayWrite
          busy={false}
          dirty
          onChange={(patch) => setEdit((current) => ({ ...current, ...patch }))}
          onClose={() => {}}
          onSave={saved}
          onDelete={() => {}}
          items={[]}
          flat
        />
      </FlatHost.Provider>
    </MemoryRouter>
  );
}

it('opens a new pop-up for recipients and saves the selected role', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<InteractivePanel />);
  });
  const items = renderer.root.findByType(AlertActions).findByType(AddMenu).props.items;
  const popup = items.find((one: { label: string }) => one.label === 'Pop-up');
  await act(async () => popup.onSelect());
  const recipients = renderer.root.findByType(PartPanel).findByType(RecipientRows);
  await act(async () => {
    recipients.props.onChange({ ...recipients.props.value, roles: ['operator'] });
  });
  expect(renderer.root.findByType(PartPanel).props.edit.actions[1]).toMatchObject({
    kind: 'popup',
    to: { roles: ['operator'] },
  });
  renderer.root
    .findAllByType('button')
    .find((one) => one.children.includes('Save') && !one.props.disabled)
    ?.props.onClick();
  expect(saved).toHaveBeenCalledOnce();
  await act(async () => renderer.unmount());
});
