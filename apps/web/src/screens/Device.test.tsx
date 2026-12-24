import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, api, type DeviceRequest } from '@/api';
import { Approval, Request, tooMany } from './Device';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', globalThis);

vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return { ...actual, api: { ...actual.api, get: vi.fn() } };
});

const request: DeviceRequest = {
  userCode: 'ABCD-EFGH',
  client: 'routly-cli',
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

  it('says a 429 as SignIn does and passes any other refusal through', () => {
    expect(() => tooMany(new ApiError(429, 'too many tries'))).toThrow(
      'Too many tries. Wait a moment and try again.',
    );
    expect(() => tooMany(new ApiError(404, 'no such code'))).toThrow('no such code');
  });

  it('never shows the previous code after the new request has answered', async () => {
    let release!: (answer: DeviceRequest) => void;
    const old = new Promise<DeviceRequest>((resolve) => {
      release = resolve;
    });
    const next = { ...request, userCode: 'IJKL-MNOP', client: 'routly-new' };
    vi.mocked(api.get).mockReturnValueOnce(old).mockReturnValueOnce(Promise.resolve(next));
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<Request code="ABCD-EFGH" onAgain={() => {}} />);
    });
    await act(async () => {
      renderer!.update(<Request code="IJKL-MNOP" onAgain={() => {}} />);
    });
    await act(async () => {
      release(request);
      await old;
    });
    const shown = JSON.stringify(renderer!.toJSON());
    expect(shown).toContain(next.client);
    expect(shown).not.toContain(request.client);
    await act(async () => renderer!.unmount());
  });
});
