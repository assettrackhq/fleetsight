import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ApiRequest } from '@/api';
import { apiRequests } from '@/mock/fixtures';
import { apiRequestColumns } from './apiRequestColumns';

const from = (row: Partial<ApiRequest>) =>
  renderToStaticMarkup(
    apiRequestColumns(() => {})
      .find((column) => column.key === 'from')
      ?.cell({ ...(apiRequests[0] as ApiRequest), ...row }),
  );

it('names the country beside the address, and says when it is unknown', () => {
  expect(from({ country: 'NL' })).toContain('Netherlands');
  expect(from({ country: null })).toContain('Unknown country');
});
