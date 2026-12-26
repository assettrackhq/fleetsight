// Only the named hosted evidence entry imports the payload, transport and observation hook.
export function installFixtureClient(): void {
  const { installFixtureTransport } = require('./fixtures');
  installFixtureTransport(require('./navigation.fixture').createFixtureTransport);
}
