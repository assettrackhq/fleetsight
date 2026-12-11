# Contributing

## What belongs here

FleetSight is deliberately small: six screens, one tenant, one box. The test for a new
feature is whether an owner with two cameras cannot work without it. Resellers, partner
screens, geofences, driver scoring and multi-depot belong to the hosted multi-tenant
edition, not here.
[docs/01-scope.md](docs/01-scope.md) lists what was cut and why; a pull request that brings
one of those back has to argue with that file.

Protocol work is the exception worth having. Alarm codes, position extensions and
attachment quirks differ between vendors, and a patch that makes another camera model
work, with the raw frame that proves it, is welcome.

## Before a pull request

```sh
pnpm install
pnpm check
pnpm -r type-check
pnpm -r test
pnpm --filter @fleetsight-core/web build
```

That is what CI runs. A change to anything that parses or signs should come with a test built
from the sample that shows it working. [AGENTS.md](AGENTS.md) says where each kind of change goes.

Commits here read as prose: what changed and why it had to, in the present tense, no
prefixes or ticket numbers. Match the file you are editing — comments explain reasons, not
mechanics.

## Licensing of contributions

The project is AGPL-3.0-or-later, and a commercial licence is offered to operators who
cannot take the AGPL. By opening a pull request you agree that your contribution ships
under the AGPL and may also be offered under that commercial licence. If you cannot agree
to the second part, say so in the pull request and it can be discussed before review.

## Bugs

Open an issue with the camera model and firmware, the port it connected on, and the
gateway log line. A guess about the cause is useful; the frame is better.
