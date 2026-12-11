/// The stand's owner: playwright.config.ts hands it to stand.sh, which seeds it, and the specs sign in
/// with it. A test value for a throwaway database that lives as long as one run.
export const OWNER = { email: 'e2e@example.com', password: 'e2e smoke password' };
