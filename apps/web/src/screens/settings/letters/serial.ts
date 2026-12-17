/** Runs each job after the one before it, so two writes never reach the server out of order. */
export function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return function run<T>(job: () => Promise<T>): Promise<T> {
    const done = tail.then(job);
    tail = done.catch(() => {});
    return done;
  };
}
