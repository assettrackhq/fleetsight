# @routly/sdk

The reviewer's loop as nine calls and a file address, over `@routly/contract`. Apache-2.0, so
a client of any licence may use it — see `NOTICE`.

```ts
import { createClient } from '@routly/sdk';

const api = createClient(); // the install that served the page
// createClient({ baseUrl: 'https://fleet.example' }) for anything else

await api.signIn({ email, password });
const me = await api.me();
const { events, total } = await api.events({ review: 'new', pageSize: 20 });
const [first] = events;
if (first) {
  const card = await api.event(first.event.id);
  await api.review(card.event.id, { status: 'in_review', assigneeId: me.id });
  await api.comment(card.event.id, 'spoke to the driver');
}
```

Every answer is parsed through the contract. A refusal throws `RoutlyError` with its status; an
answer that does not match throws `ContractError`, which means the install and the SDK disagree
about the wire — not something to paper over at the call site.

Every call takes `{ signal }` last, and `createClient({ timeoutMs })` bounds each call from the
request to the end of the body; either one rejects with the signal's reason.

The session is an HttpOnly cookie, so a browser on the install's own origin needs nothing further.
A client that keeps its own credential passes `headers`, a function read before every call.

`GET /v1/openapi.json` on any install serves the same description, for a client that would rather
generate its own types.

Driver-scoped report templates and supported alert bodies are exported as typed examples from
`groupTripReport` and `ignitionAlertForGroup`. Their fields come from `@routly/contract`; the SDK
does not re-declare those reports or alerts. These examples document body construction only: they
are not new SDK HTTP methods.
