// One at a time, in the order asked: what several promises share a counted limit with runs in turn.
export function inTurn(): <T>(run: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(() => run());
    tail = next.catch(() => undefined);
    return next;
  };
}
