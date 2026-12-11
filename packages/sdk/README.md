# @fleetsight-core/sdk

The reviewer's loop as nine methods, over `@fleetsight-core/contract`. Apache-2.0, so a client of
any licence may use it — see `NOTICE`.

```ts
import { createClient } from '@fleetsight-core/sdk';

const api = createClient(); // the install that served the page
const api = createClient({ baseUrl: 'https://fleet.example' }); // anything else

await api.signIn({ email, password });
const { events, total } = await api.events({ review: 'new', pageSize: 20 });
const card = await api.event(events[0].event.id);
await api.review(card.event.id, { status: 'in_review', assigneeId: me.id });
await api.comment(card.event.id, 'spoke to the driver');
```

Every answer is parsed through the contract. A refusal throws `FleetSightError` with its status; an
answer that does not match throws `ContractError`, which means the install and the SDK disagree
about the wire — not something to paper over at the call site.

The session is an HttpOnly cookie, so a browser needs nothing further. A client that keeps its own
credential passes `headers`.

`GET /v1/openapi.json` on any install serves the same description, for a client that would rather
generate its own types.
