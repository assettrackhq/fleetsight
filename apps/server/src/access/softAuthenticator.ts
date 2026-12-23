// An authenticator in software, for the tests: it makes a passkey and signs with it as a phone or a
// security key does, and can be told to get any one part wrong.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

const UP = 0x01;
const UV = 0x04;
const ATTESTED = 0x40;

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64url');
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest();

/// The few CBOR items an attestation holds: a text, a byte string, a small map and small integers.
const head = (major: number, n: number) =>
  n < 24
    ? Buffer.from([(major << 5) | n])
    : n < 256
      ? Buffer.from([(major << 5) | 24, n])
      : Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
const int = (n: number) => (n < 0 ? head(1, -1 - n) : head(0, n));
const text = (s: string) => Buffer.concat([head(3, s.length), Buffer.from(s)]);
const bytes = (b: Uint8Array) => Buffer.concat([head(2, b.length), b]);
const map = (...pairs: Buffer[]) => Buffer.concat([head(5, pairs.length / 2), ...pairs]);

export interface Quirks {
  origin?: string;
  host?: string;
  /// Whether it checked who is holding it; true unless a test says otherwise.
  verified?: boolean;
  counter?: number;
  handle?: string | undefined;
}

export function softAuthenticator(origin: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = randomBytes(16);
  const id = b64(credentialId);
  let handle = '';

  const clientData = (type: string, challenge: string, at: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: at, crossOrigin: false }));

  const authData = (quirks: Quirks, extra = Buffer.alloc(0)) => {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(quirks.counter ?? 0);
    const flags = UP | ((quirks.verified ?? true) ? UV : 0) | (extra.length > 0 ? ATTESTED : 0);
    const host = quirks.host ?? new URL(origin).hostname;
    return Buffer.concat([sha256(host), Buffer.from([flags]), counter, extra]);
  };

  return {
    id,
    /** The answer to the creation options. */
    create(
      options: { challenge: string; user: { id: string } },
      quirks: Quirks = {},
      rk?: boolean,
    ) {
      handle = options.user.id;
      const { x, y } = publicKey.export({ format: 'jwk' });
      const cose = map(
        ...[int(1), int(2), int(3), int(-7), int(-1), int(1)],
        ...[int(-2), bytes(Buffer.from(x!, 'base64url'))],
        ...[int(-3), bytes(Buffer.from(y!, 'base64url'))],
      );
      const length = Buffer.from([0, credentialId.length]);
      const attested = Buffer.concat([Buffer.alloc(16), length, credentialId, cose]);
      return {
        id,
        rawId: id,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64(
            clientData('webauthn.create', options.challenge, quirks.origin ?? origin),
          ),
          attestationObject: b64(
            map(
              ...[text('fmt'), text('none'), text('attStmt'), map()],
              ...[text('authData'), bytes(authData(quirks, attested))],
            ),
          ),
        },
        clientExtensionResults: rk === undefined ? {} : { credProps: { rk } },
      };
    },
    /** The answer to the sign-in options. */
    get(options: { challenge: string }, quirks: Quirks = {}) {
      const client = clientData('webauthn.get', options.challenge, quirks.origin ?? origin);
      const data = authData(quirks);
      const signature = createSign('sha256')
        .update(Buffer.concat([data, sha256(client)]))
        .sign(privateKey);
      return {
        id,
        rawId: id,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64(client),
          authenticatorData: b64(data),
          signature: b64(signature),
          userHandle: 'handle' in quirks ? quirks.handle : handle,
        },
      };
    },
  };
}
