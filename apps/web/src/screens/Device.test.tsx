import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { DeviceRequest } from '@/api';
import { Approval } from './Device';

const request: DeviceRequest = {
  userCode: 'ABCD-EFGH',
  client: 'fleetsight-cli',
  ip: '10.0.0.4',
  state: 'pending',
  createdAt: '2026-12-17T10:00:00.000Z',
  expiresAt: '2026-12-17T10:10:00.000Z',
};

describe('Device page', () => {
  it('asks only for the key name before approving', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Approval
          data={request}
          name=""
          onName={() => {}}
          busy={false}
          failed={null}
          onApprove={() => {}}
          onDeny={() => {}}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('Approve');
    expect(html).toContain('Name');
    expect(html).toContain(request.client);
    for (const gone of ['Role', 'Permissions', 'Expires in']) expect(html).not.toContain(gone);
  });
});
