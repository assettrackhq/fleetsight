import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ApiKey } from '@/api';
import { keys } from '@/mock/fixtures/access';
import { KeyPanel } from './panel';
import { keyColumns } from './table';

const [owned, , legacy] = keys as [ApiKey, ApiKey, ApiKey];

describe('keyColumns', () => {
  // DataTable reads the appearance store, which has no server snapshot, so the cells render bare.
  const html = renderToStaticMarkup(
    <div>
      {keyColumns.map((c) => (
        <div key={c.key}>
          {c.header}
          {[owned, legacy].map((k) => (
            <div key={k.id}>{c.cell(k)}</div>
          ))}
        </div>
      ))}
    </div>,
  );

  it('lists each key with its owner and status', () => {
    for (const text of [
      'Owner',
      'Status',
      'Created',
      'Last used',
      owned.ownerName ?? '',
      'No owner',
    ])
      expect(html).toContain(text);
    expect(html).toContain('Active');
    expect(html).toContain('Revoked');
  });

  it('offers no way to make a key', () => {
    expect(html).not.toContain('New key');
    expect(html).not.toMatch(/>\s*Create( API key)?\s*</);
  });
});

describe('KeyPanel', () => {
  it('says who created the key', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <KeyPanel
          apiKey={{ ...owned, createdBy: 'Olga' }}
          state="Active"
          mayWrite
          onClose={() => {}}
          onRestrict={() => {}}
          onRevoke={() => {}}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('Created by Olga');
    expect(html).toContain('Permissions');
    expect(html).toContain('2 IP ranges, 1 country');
  });
});
