/**
 * Groups points that would draw over each other: each point joins the first group with a point
 * within `reach` px of it on both axes, else starts its own. Order is kept, so a group's first
 * point, where its marker stands, does not jump between polls.
 *
 * Points are binned into cells of `reach` px, so a point only meets the members of the nine cells
 * around it rather than every group so far.
 */
export function groupNear<T>(points: { item: T; x: number; y: number }[], reach: number): T[][] {
  const groups: T[][] = [];
  if (!(reach > 0)) return points.map((p) => [p.item]);
  const cells = new Map<number, { x: number; y: number; group: number }[]>();
  const cellOf = (v: number) => Math.floor(v / reach);
  // One number per cell: rows are 2^21 apart, far more cells than any screen has.
  const keyOf = (cx: number, cy: number) => cx * 2 ** 21 + cy;
  for (const p of points) {
    const cx = cellOf(p.x);
    const cy = cellOf(p.y);
    let first = -1;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = cells.get(keyOf(cx + dx, cy + dy));
        if (!cell) continue;
        for (const q of cell) {
          if (Math.abs(p.x - q.x) < reach && Math.abs(p.y - q.y) < reach) {
            if (first < 0 || q.group < first) first = q.group;
          }
        }
      }
    }
    const group = first < 0 ? groups.push([p.item]) - 1 : first;
    if (first >= 0) groups[group]?.push(p.item);
    const key = keyOf(cx, cy);
    const cell = cells.get(key);
    if (cell) cell.push({ x: p.x, y: p.y, group });
    else cells.set(key, [{ x: p.x, y: p.y, group }]);
  }
  return groups;
}
