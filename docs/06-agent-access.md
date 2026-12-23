# Agent access

How an agent authenticates to this install, and how narrow its rights can be made. Written
before the code, because the question it answers — OAuth or keys — decides the shape of
everything after it.

## What the spec asks for

MCP's authorization section (revisions 2025-06-18, 2025-11-25 and 2026-07-28) describes one
model: the MCP server is an OAuth 2.1 protected resource, the client discovers an
authorization server through Protected Resource Metadata (RFC 9728) at
`/.well-known/oauth-protected-resource`, reads that server's own metadata (RFC 8414), runs
an authorization code flow with PKCE, and binds the token to this resource with a `resource`
parameter (RFC 8707) so a token minted for one server cannot be replayed at another. Clients
that have no registration get one through Dynamic Client Registration (RFC 7591) — deprecated
in 2026-07-28 in favour of Client ID Metadata Documents. A request without a token is refused
with 401 and a `WWW-Authenticate` challenge naming the metadata URL; a token that lacks a
scope is refused with 403 and `insufficient_scope`.

Two words in that section matter more than the rest of it. Authorization is **OPTIONAL**, and
an HTTP transport **SHOULD** — not MUST — conform. The scopes themselves are entirely
server-defined: the spec says what to publish and how to refuse, never what the names are.

## What this install is

One company, one box, one owner, its own hardware. The principals are the people in the
`user` table and the keys the owner mints for agents. There is no third party asking for
delegated access to someone else's fleet, no consent screen to show and nobody to show it to,
and no multi-tenant boundary for a `resource` parameter to protect.

A full OAuth 2.1 authorization server inside this process would mean an issuer identity, an
authorization endpoint with a login and a consent page, a token endpoint, PKCE verification,
refresh token rotation, client registration or metadata document fetching, key rotation for
the signing material, and `iss` validation on the way back — all of it for a single principal
that the owner has already authenticated by sitting in front of the console. The failure modes
of that machinery (a mis-rotated signing key, a token endpoint reachable before the login is)
are worse than the one it removes.

## The decision

**Keys with an explicit action set, plus discovery metadata.** A key stays what it is today —
an opaque `fsk_…` secret sent as `Authorization: Bearer` or `x-api-key` — and gains two
things: the set of actions it may perform and a visible last-used stamp. A key has no expiry:
the contract takes only a name, and the server always writes `expiresAt: null`. The
server publishes Protected Resource Metadata and answers a keyless call with a
`WWW-Authenticate` challenge, so a client that speaks the spec can at least learn what it is
talking to and what rights exist, rather than guessing from a 401.

This is the shape both of the credentials worth copying. A GitHub fine-grained personal access
token carries a permission set chosen per resource, a mandatory expiry and a last-used date; a
Stripe restricted key carries read and write separately per resource. Neither is an OAuth
flow, both are what a machine principal in a single account actually needs, and both make the
blast radius of a leak a property the issuer chose rather than a property of the account.

**Nothing about how a key reaches a client changes.** The header is the same, the
`.mcp.json` snippet the console shows is the same, and every key already minted keeps working;
it simply carries the full action set its role allowed before, and has no expiry. There is no
breaking change here, which is the main reason this option wins over the next one.

### What the action set is

The one action table in `packages/contract/src/plain/access.ts`, which `access/rbac.ts` only
re-exports, stays the only list of rights in the product. A key's actions are always a subset of
what its role allows, and always a subset of `KEY_ACTIONS` —
the ceiling of what any key may ever do, whatever role it carries. Three actions sit
permanently outside that ceiling: `keys.write`, because a key that can mint keys is a
privilege escalation with extra steps; `users.write`, because a leaked key must not be able to
lock its owner out of their own console; and `media.delete`, because evidence deletion is not
an errand to delegate. `guard()` asks three questions on every call — is the key live, is the
action inside the key's own set, does the role allow it — and refuses with a hint that says
which of the three failed, because an agent reads the hint and a human reads the audit row.

Scope hierarchies, which 2026-07-28 makes a MUST for servers that publish them, fall out of
this for free: the actions are flat, so no action implies another, and the subset check is the
whole of the rule.

## What was rejected

**A full in-process OAuth 2.1 authorization server.** Correct by the letter of the spec and
the only answer if this were multi-tenant SaaS. Here it is a login page, a consent page and a
token lifecycle for one owner who is already logged in, and a large new attack surface on a
box that is meant to be unattended. Revisit if the product ever serves a fleet it does not
own.

**Delegating to an external identity provider** — Auth0, Keycloak, the customer's Entra. It
solves a problem this install does not have, and it makes an air-gapped or
intermittently-connected box unable to authenticate an agent sitting on the same LAN. A
single-tenant appliance that needs the internet to let its own owner's agent read its own
database is worse than one that does not.

**Keeping role-only keys.** The cheapest option, and the one being replaced. A role is three
points on a line; what an agent needs is a set. An agent that only reads reports has no reason
to hold `sd.request`, and an owner who can only choose between `viewer` and `operator` cannot
express that.

**A second rights list for keys, beside the role table.** Tempting, because key rights and
console rights are not quite the same question. Rejected: two tables drift, and the day they
disagree is the day a refusal cannot be explained. The ceiling (`KEY_ACTIONS`) is a filter
over the one table, not a table of its own.

## Thresholds

A key has no expiry: `createApiKey` always writes `expiresAt: null`, and the console mints one
from a name alone. The access thresholds that do exist — how often a last-used stamp is
written, how long a device code waits for approval, and the sign-in and passkey limits —
live in `config/limits.ts` under `access`, as `FS_*` variables like every other number an
install might want different.
