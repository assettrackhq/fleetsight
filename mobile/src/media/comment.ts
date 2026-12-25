/** A posted callback is the only place a caller should clear its draft and reload its thread. */
export async function postMediaComment(
  draft: string,
  send: (body: string) => Promise<unknown>,
  posted: () => void,
): Promise<boolean> {
  const body = draft.trim();
  if (!body || (await send(body)) === null) return false;
  posted();
  return true;
}
