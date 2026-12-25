export type ConfigurationRow = { id: string; key: string; value: string };
export type QuestionDraft = { keys?: string; values?: ConfigurationRow[] };

/** IDs stay independent of key text so editing a key never remounts its input. */
export function editableRows(
  values: Record<string, string> | undefined,
  pairs?: [string, string][],
): ConfigurationRow[] {
  const entries = pairs ?? Object.entries(values ?? {});
  return entries.length
    ? entries.map(([key, value], index) => ({ id: `row-${index}`, key, value }))
    : [{ id: 'row-0', key: '', value: '' }];
}

export function draftValues(rows: ConfigurationRow[]): Record<string, string> {
  return Object.fromEntries(rows.map((row) => [row.key.trim(), row.value]));
}
