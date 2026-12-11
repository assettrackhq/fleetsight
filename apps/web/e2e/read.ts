import type { Page } from '@playwright/test';

/** A GET on the API with the page's session, for what a test needs to know before it looks. */
export async function read<T>(page: Page, path: string): Promise<T> {
  const answer = await page.request.get(path);
  if (!answer.ok()) throw new Error(`GET ${path} answered ${answer.status()}`);
  return (await answer.json()) as T;
}
