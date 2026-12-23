import { expect, it } from 'vitest';
import { ALL, heldKeys, serially, unitLane, waitingKeys } from './lanes.js';

/// A turn on `lane` that stays open until the returned release is called.
const held = (lane: string) => {
  let release = () => {};
  const done = serially(lane, () => new Promise<void>((finish) => (release = finish)));
  return { done, release: () => release() };
};

const tick = () => new Promise((done) => setTimeout(done, 5));

it('runs turns on different units beside each other', async () => {
  const slow = held(unitLane('a'));
  const order: string[] = [];
  await serially(unitLane('b'), async () => {
    order.push('b');
  });
  expect(order).toEqual(['b']);
  slow.release();
  await slow.done;
});

it('keeps the order of turns on one unit', async () => {
  const order: string[] = [];
  let release = () => {};
  const first = serially(unitLane('a'), async () => {
    order.push('first');
    await new Promise<void>((done) => (release = done));
    order.push('first end');
  });
  const second = serially(unitLane('a'), async () => {
    order.push('second');
  });
  await tick();
  expect(order).toEqual(['first']);
  release();
  await Promise.all([first, second]);
  expect(order).toEqual(['first', 'first end', 'second']);
});

it('does not let a later turn on a blocked unit jump ahead of an earlier one', async () => {
  const holder = held(unitLane('a'));
  const order: string[] = [];
  const waiting = [1, 2, 3].map((n) =>
    serially(unitLane('a'), async () => {
      order.push(`a${n}`);
    }),
  );
  /// Another unit's turn passes the queue while those three wait.
  await serially(unitLane('b'), async () => {
    order.push('b');
  });
  expect(order).toEqual(['b']);
  holder.release();
  await Promise.all([holder.done, ...waiting]);
  expect(order).toEqual(['b', 'a1', 'a2', 'a3']);
});

it('waits for every unit of a multi-unit turn at once and holds none while waiting', async () => {
  const a = held(unitLane('a'));
  const b = held(unitLane('b'));
  const order: string[] = [];
  const both = serially([unitLane('a'), unitLane('b')], async () => {
    order.push('both');
  });
  await serially(unitLane('c'), async () => {
    order.push('c');
  });
  expect(order).toEqual(['c']);
  a.release();
  await a.done;
  await tick();
  expect(order).toEqual(['c']);
  b.release();
  await Promise.all([b.done, both]);
  expect(order).toEqual(['c', 'both']);
});

it('holds the process-wide turn until running units finish and keeps later ones behind it', async () => {
  const running = held(unitLane('a'));
  const order: string[] = [];
  const everywhere = serially(ALL, async () => {
    order.push('all');
  });
  const later = serially(unitLane('b'), async () => {
    order.push('b');
  });
  await tick();
  expect(order).toEqual([]);
  running.release();
  await Promise.all([running.done, everywhere, later]);
  expect(order).toEqual(['all', 'b']);
});

it('holds a process-wide turn back while a turn with no keys of its own is running', async () => {
  const order: string[] = [];
  let release = () => {};
  const bare = serially([], async () => {
    order.push('bare');
    await new Promise<void>((done) => (release = done));
  });
  const everywhere = serially(ALL, async () => {
    order.push('all');
  });
  await tick();
  expect(order).toEqual(['bare']);
  release();
  await Promise.all([bare, everywhere]);
  expect(order).toEqual(['bare', 'all']);
});

it('takes a lane its own chain already holds without waiting for it', async () => {
  const order: string[] = [];
  await serially(ALL, async () => {
    await serially(unitLane('held-by-chain'), async () => {
      order.push('inner');
    });
    order.push('outer');
  });
  expect(order).toEqual(['inner', 'outer']);
});

it('queues a callback that outlived an ALL turn behind the lane it now asks for', async () => {
  const order: string[] = [];
  let deferred = () => Promise.resolve();
  await serially(ALL, async () => {
    deferred = () =>
      serially(unitLane('late'), async () => {
        order.push('late');
      });
  });
  const holder = held(unitLane('late'));
  const ran = deferred();
  expect(waitingKeys()).toEqual([unitLane('late')]);
  await Promise.resolve();
  expect(order).toEqual([]);
  holder.release();
  await Promise.all([holder.done, ran]);
  expect(order).toEqual(['late']);
});

it('queues a callback that outlived a unit turn behind an ALL turn', async () => {
  const order: string[] = [];
  let deferred = () => Promise.resolve();
  await serially(unitLane('gone'), async () => {
    deferred = () =>
      serially(unitLane('gone'), async () => {
        order.push('deferred');
      });
  });
  const everywhere = held(ALL);
  const ran = deferred();
  expect(waitingKeys()).toEqual([unitLane('gone')]);
  await Promise.resolve();
  expect(order).toEqual([]);
  everywhere.release();
  await Promise.all([everywhere.done, ran]);
  expect(order).toEqual(['deferred']);
});

it('keeps ALL held for a nested turn that outlives the ALL turn that spawned it', async () => {
  let releaseChild = () => {};
  let child: Promise<void> | undefined;
  await serially(ALL, async () => {
    child = serially(unitLane('child-lane'), async () => {
      await new Promise<void>((done) => (releaseChild = done));
    });
  });
  expect(heldKeys()).toContain(ALL);
  let nextRan = false;
  const next = serially(ALL, async () => {
    nextRan = true;
  });
  expect(waitingKeys()).toContain(ALL);
  await Promise.resolve();
  expect(nextRan).toBe(false);
  releaseChild();
  await Promise.all([child, next]);
  expect(nextRan).toBe(true);
  expect(heldKeys()).toEqual([]);
});

it('keeps a unit lane held for a nested turn that outlives the turn that spawned it', async () => {
  let releaseChild = () => {};
  let child: Promise<void> | undefined;
  await serially(unitLane('held'), async () => {
    child = serially(unitLane('held'), async () => {
      await new Promise<void>((done) => (releaseChild = done));
    });
  });
  expect(heldKeys()).toEqual([unitLane('held')]);
  let nextRan = false;
  const next = serially(unitLane('held'), async () => {
    nextRan = true;
  });
  expect(waitingKeys()).toEqual([unitLane('held')]);
  await Promise.resolve();
  expect(nextRan).toBe(false);
  releaseChild();
  await Promise.all([child, next]);
  expect(nextRan).toBe(true);
  expect(heldKeys()).toEqual([]);
});

it('keeps borrowed keys held while a nested turn waits for a new lane', async () => {
  const holder = held(unitLane('new-lane'));
  let releaseChild = () => {};
  let childBegan = () => {};
  const childStarted = new Promise<void>((done) => (childBegan = done));
  let child: Promise<void> | undefined;
  await serially(unitLane('borrowed'), async () => {
    child = serially(unitLane('new-lane'), async () => {
      childBegan();
      await new Promise<void>((done) => (releaseChild = done));
    });
  });
  expect(heldKeys().sort()).toEqual([unitLane('borrowed'), unitLane('new-lane')].sort());
  expect(waitingKeys()).toEqual([unitLane('new-lane')]);
  let sameRan = false;
  const same = serially(unitLane('borrowed'), async () => {
    sameRan = true;
  });
  expect(waitingKeys()).toContain(unitLane('borrowed'));
  holder.release();
  await holder.done;
  await childStarted;
  expect(sameRan).toBe(false);
  releaseChild();
  await Promise.all([child, same]);
  expect(sameRan).toBe(true);
  expect(heldKeys()).toEqual([]);
});

it('holds ALL back for a nested turn that outlives its parent unit turn', async () => {
  let releaseChild = () => {};
  let child: Promise<void> | undefined;
  await serially(unitLane('parent'), async () => {
    child = serially(unitLane('parent'), async () => {
      await new Promise<void>((done) => (releaseChild = done));
    });
  });
  let allRan = false;
  const everywhere = serially(ALL, async () => {
    allRan = true;
  });
  expect(waitingKeys()).toContain(ALL);
  await Promise.resolve();
  expect(allRan).toBe(false);
  releaseChild();
  await Promise.all([child, everywhere]);
  expect(allRan).toBe(true);
  expect(heldKeys()).toEqual([]);
});

it('does not starve a waiting process-wide turn behind a stream of unit turns', async () => {
  const running = held(unitLane('a'));
  const order: string[] = [];
  const everywhere = serially(ALL, async () => {
    order.push('all');
  });
  const queued = ['b', 'c', 'd'].map((id) =>
    serially(unitLane(id), async () => {
      order.push(id);
    }),
  );
  await tick();
  running.release();
  await Promise.all([running.done, everywhere, ...queued]);
  expect(order).toEqual(['all', 'b', 'c', 'd']);
});

it('releases the keys of a failed turn before the caller sees the rejection', async () => {
  await expect(
    serially(unitLane('a'), async () => {
      throw new Error('turn failed');
    }),
  ).rejects.toThrow('turn failed');
  /// The lane is free the moment the caller's catch runs: no microtask has to pass first.
  let ran = false;
  const next = serially(unitLane('a'), async () => {
    ran = true;
  });
  await next;
  expect(ran).toBe(true);
});

it('drops a unit key once its turn ends, so the held set does not grow with units seen', async () => {
  for (let n = 0; n < 50; n++) await serially(unitLane(`unit-${n}`), async () => {});
  expect(heldKeys()).toEqual([]);
});

it('runs a queued turn in the organisation that asked for it, not the one that released it', async () => {
  const { withOrg, currentOrg } = await import('../../db/org.js');
  const holder = held(unitLane('ctx'));
  const seen: string[] = [];
  const queued = withOrg('org-waiter', () =>
    serially(unitLane('ctx'), async () => {
      seen.push(currentOrg());
    }),
  );
  await tick();
  await withOrg('org-holder', async () => {
    holder.release();
    await holder.done;
  });
  await queued;
  expect(seen).toEqual(['org-waiter']);
});

it("runs a turn queued inside a transaction in that transaction, not the releasing turn's", async () => {
  const { db } = await import('../../db/client.js');
  const { currentOrg, transactionOf, withOrg } = await import('../../db/org.js');
  const holder = held(unitLane('ctx-tx'));
  let seenTx: unknown;
  let seenOrg: string | undefined;
  const queued = withOrg('org-queued', () =>
    db.transaction(async (tx) => {
      const turn = serially(unitLane('ctx-tx'), async () => {
        seenTx = transactionOf.getStore();
        seenOrg = currentOrg();
      });
      await tick();
      await withOrg('org-releasing', async () => {
        holder.release();
        await holder.done;
      });
      await turn;
      return tx;
    }),
  );
  const tx = await queued;
  expect(seenTx).toBe(tx);
  expect(seenOrg).toBe('org-queued');
});

it("keeps each queued caller in its own organisation, not the releasing turn's", async () => {
  const { currentOrg, withOrg } = await import('../../db/org.js');
  const holder = held(unitLane('ctx-two'));
  const seen: string[] = [];
  const one = withOrg('org-one', () =>
    serially(unitLane('ctx-two'), async () => {
      seen.push(currentOrg());
    }),
  );
  const two = withOrg('org-two', () =>
    serially(unitLane('ctx-two'), async () => {
      seen.push(currentOrg());
    }),
  );
  await tick();
  await withOrg('org-releasing', async () => {
    holder.release();
    await holder.done;
  });
  await Promise.all([one, two]);
  expect(seen).toEqual(['org-one', 'org-two']);
});

it('runs a turn that asks for no lane inside the process-wide turn it is part of', async () => {
  const order: string[] = [];
  await serially(ALL, async () => {
    await serially([], async () => {
      order.push('inner');
    });
    order.push('outer');
  });
  expect(order).toEqual(['inner', 'outer']);
});
