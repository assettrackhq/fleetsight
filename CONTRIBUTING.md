# Contributing

Thank you for looking. This file says what kind of change fits here, how to check one before you
send it, and what happens to it once it lands.

## Where to start

| You want to…                   | Go to                                                                                                                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask how something works        | [Discussions, Q&A](https://github.com/assettrackhq/routly/discussions/categories/q-a)                                                                                                                                  |
| Propose a feature              | [Discussions, Ideas](https://github.com/assettrackhq/routly/discussions/categories/ideas) first, [a feature request](https://github.com/assettrackhq/routly/issues/new?template=feature_request.yml) once it is agreed |
| Report a bug                   | [A bug report](https://github.com/assettrackhq/routly/issues/new?template=bug_report.yml)                                                                                                                              |
| Make another camera model work | [A camera report](https://github.com/assettrackhq/routly/issues/new?template=camera_support.yml)                                                                                                                       |
| Report a vulnerability         | Privately, as [SECURITY.md](SECURITY.md) says; never in an issue                                                                                                                                                       |

Anything larger than a small fix starts as an issue or a discussion, so the change is agreed before
the work goes into it. A pull request that arrives without one may wait, or be closed with a pointer
to the scope below.

## What belongs here

Routly is deliberately small: six screens, one tenant, one box. The test for a new
feature is whether an owner with two cameras cannot work without it. Resellers, partner
screens, geofences, driver scoring and multi-depot belong to the hosted multi-tenant
edition, not here.
[docs/01-scope.md](docs/01-scope.md) lists what was cut and why; a pull request that brings
one of those back has to argue with that file.

Protocol work is the exception worth having. Alarm codes, position extensions and
attachment quirks differ between vendors, and a patch that makes another camera model
work, with the raw frame that proves it, is welcome.

## Setting up

[docs/05-develop.md](docs/05-develop.md) builds the project from a clone: Node 26, pnpm 12
(`npm install -g pnpm@12`; `package.json` pins the exact release) and, for the gateway, Go. No database server is
needed; the server runs an embedded Postgres when `FS_DATABASE_URL` is unset.
[AGENTS.md](AGENTS.md) says where each kind of change goes and which rules the linter holds.

## Before a pull request

```sh
pnpm install
pnpm check
pnpm max-lines
pnpm -r type-check
pnpm mobile-types
pnpm -r test
pnpm --filter @routly/web build
cd gateway && gofmt -l . && go vet ./... && go test ./...   # when gateway/ changed
```

That is what CI runs, and a pull request merges only when it is green. A change to anything
that parses or signs comes with a test built from the sample that shows it working. A change
to the API starts in `packages/contract`; AGENTS.md, "Changing the surface", lists the steps.

Code written with an assistant is welcome on the same terms as any other: the person who opens
the pull request has read every line, has run the checks above, and can explain the change.

## Commits and pull requests

Commits read as prose: a present-tense statement of at most 72 characters ("Zones gain a
colour", not "Add zone colour") with no prefix or ticket number, a blank line, then why the
change is needed. A pull request past 1500 changed lines, generated files aside, is refused
unless its description says in a `Large:` line why it does not split. The last paragraph holds the
trailers, and `Checked:` names the commands you ran. `pnpm install` installs a `commit-msg`
hook that checks this as you commit; AGENTS.md, "Commits and pull requests", has the whole rule.

A pull request is squash-merged, so its title and description become the commit: the template
asks for why, what changes and what is not covered. A maintainer reviews it and merges it
through the merge queue, which runs CI once more on top of the current `main`.

## Licensing of contributions

The server, the console and the gateway are AGPL-3.0-or-later, and a commercial licence is
offered to operators who cannot take the AGPL. `packages/contract`, `packages/sdk` and
`mobile/` are Apache-2.0, each with its own `LICENSE`.

By opening a pull request you agree that your contribution ships under the licence of the
folder it changes and may also be offered under that commercial licence. If you cannot agree
to the second part, say so in the pull request and it can be discussed before review.

## Bugs

Open an issue with the camera model and firmware, the port it connected on, and the
gateway log line. A guess about the cause is useful; the frame is better.

## Conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
