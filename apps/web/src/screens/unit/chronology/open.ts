// What `open=` in a unit's address names: a task by its id, or a trip or a stop of the span.
// A bare id is a task, so links made before trips and stops could open keep working.

export type Opened =
  | { kind: 'task'; id: string }
  | { kind: 'trip'; id: string }
  | { kind: 'stop'; at: string };

export function readOpen(value: string | null): Opened | null {
  if (!value) return null;
  if (value.startsWith('trip:')) return { kind: 'trip', id: value.slice(5) };
  if (value.startsWith('stop:')) return { kind: 'stop', at: value.slice(5) };
  return { kind: 'task', id: value };
}

export function writeOpen(item: Opened): string {
  if (item.kind === 'trip') return `trip:${item.id}`;
  if (item.kind === 'stop') return `stop:${item.at}`;
  return item.id;
}
