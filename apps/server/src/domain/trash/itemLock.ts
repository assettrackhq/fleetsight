// One trash item's drop/purge and restore take turns: a drop's storage work runs outside any
// database transaction, so the lock is what keeps a restore from putting the record back while its
// file is being removed.
const tails = new Map<string, Promise<void>>();

export async function withItemLock<T>(trashId: string, work: () => Promise<T>): Promise<T> {
  const before = tails.get(trashId) ?? Promise.resolve();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const tail = before.then(() => held);
  tails.set(trashId, tail);
  await before;
  try {
    return await work();
  } finally {
    release();
    if (tails.get(trashId) === tail) tails.delete(trashId);
  }
}
