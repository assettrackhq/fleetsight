/// The conditions of a filter that are filled in, down through `all` and `any`; a branch left with
/// none is dropped, since the spec refuses an empty one.
export function typedOf(nodes: unknown[]): unknown[] {
  return nodes.flatMap((node) => {
    const one = (node ?? {}) as Record<string, unknown>;
    const branch = Array.isArray(one.all) ? 'all' : Array.isArray(one.any) ? 'any' : undefined;
    if (branch) {
      const inside = typedOf(one[branch] as unknown[]);
      return inside.length > 0 ? [{ ...one, [branch]: inside }] : [];
    }
    return one.value !== '' && one.value !== undefined ? [node] : [];
  });
}
