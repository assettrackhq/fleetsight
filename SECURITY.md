# Security

## Reporting

Report privately, not in an issue: the **Security** tab of this repository, "Report a
vulnerability". That opens a private advisory only the maintainers can read.

Useful in a report: what an attacker gets, the request or frame that does it, and the
commit you tested. A proof of concept against your own install is welcome; please do not
test against someone else's cameras.

Expect an acknowledgement within a week. This is a small project — there is no bounty, and
there is no embargo you have to honour beyond giving a fix time to land.

## What is in scope

The server and console in this repository, `deploy/install.sh`, and the compose and Caddy
configuration beside it, and the camera gateway in `gateway/`. The protocol library jt808 is its own repository.

Two things are known and deliberate, so they are not findings. The camera ports accept
plain TCP, because JT/T 808 devices offer nothing else; keep them on a host you are willing
to expose. The install script prints the owner password once and writes the generated
secrets to `/opt/fleetsight/.env` — that file is the keys to the install.
