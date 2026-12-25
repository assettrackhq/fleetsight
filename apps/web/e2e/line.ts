// One unit's line in the list on Monitoring, found by the button its name is.
import type { Page } from '@playwright/test';

export const line = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name, exact: true }) });
