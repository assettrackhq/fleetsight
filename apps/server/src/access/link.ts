/// The answer to a one-time link (invitation, password reset) that was already claimed or never
/// existed: the two are not told apart, so a guess learns nothing.
export const USED = {
  ok: false,
  why: 'this link has been used already, or never existed',
} as const;
