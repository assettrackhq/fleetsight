/// Same rule as the SQL in drizzle/0040: the first word is the first name, the rest the last.
export const splitName = (name: string): { firstName: string; lastName: string } => {
  const first = name.split(' ')[0]!;
  return { firstName: first, lastName: name.slice(first.length).trim() };
};

export const fullName = (firstName: string, lastName: string): string =>
  `${firstName} ${lastName}`.trim();
