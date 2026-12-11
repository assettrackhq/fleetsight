/// What a person typed as a thread line: trimmed, and empty when it was not a string.
export const lineOf = (raw: unknown): string => (typeof raw === 'string' ? raw.trim() : '');
