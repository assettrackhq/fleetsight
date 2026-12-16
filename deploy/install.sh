#!/bin/sh
# One command on a fresh Debian or Ubuntu box: Docker, the compose file, secrets, TLS.
# curl -fsSL https://get.fleetsight.app | sh -- and answer two questions.
#
# Run again to upgrade: it keeps the .env it wrote the first time and only pulls new images.
set -eu

DIR=${FS_DIR:-/opt/fleetsight}
RAW=${FS_RAW:-https://raw.githubusercontent.com/assettrackhq/fleetsight/main/deploy}

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run this as root: sudo sh install.sh"

# Asking is only possible when a terminal is attached. Piped into sh, the two answers have to
# arrive as environment variables, so say that instead of reading the script itself as input.
ask() {
	eval "current=\${$1:-}"
	[ -n "$current" ] && return 0
	[ -t 0 ] || die "$1 is not set. Run: $1=... FS_ACME_EMAIL=... sh -c \"\$(curl -fsSL https://get.fleetsight.app)\""
	printf '%s: ' "$2"
	read -r answer
	[ -n "$answer" ] || die "$1 cannot be empty"
	eval "$1=\$answer"
}

if ! command -v docker >/dev/null 2>&1; then
	say "Installing Docker."
	curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "this Docker has no compose plugin; install docker-compose-plugin"

mkdir -p "$DIR"
cd "$DIR"

say "Downloading the compose file."
curl -fsSL "$RAW/compose.yaml" -o compose.yaml.new
curl -fsSL "$RAW/Caddyfile" -o Caddyfile.new
curl -fsSL "$RAW/postgres-init.sh" -o postgres-init.sh.new
mv compose.yaml.new compose.yaml
mv Caddyfile.new Caddyfile
mv postgres-init.sh.new postgres-init.sh

if [ -f .env ]; then
	say "Keeping the .env already here."
else
	ask FS_DOMAIN "The name the console will be opened at (fleet.example.com)"
	ask FS_ACME_EMAIL "An email for the certificate"
	# The cameras dial the same name unless someone says otherwise. It has to resolve to this
	# box: a camera keeps the address it was given until the cab is opened again.
	FS_PUBLIC_HOST=${FS_PUBLIC_HOST:-$FS_DOMAIN}

	umask 077
	cat > .env <<ENV
FS_DOMAIN=$FS_DOMAIN
FS_ACME_EMAIL=$FS_ACME_EMAIL
FS_PUBLIC_HOST=$FS_PUBLIC_HOST
FS_INGEST_SECRET=$(openssl rand -hex 32)
FS_GATEWAY_TOKEN=$(openssl rand -hex 32)
FS_SECRET_KEY=$(openssl rand -hex 32)
FS_FTP_PASS=$(openssl rand -hex 16)
FS_DB_PASSWORD=$(openssl rand -hex 24)
FS_DB_APP_PASSWORD=$(openssl rand -hex 24)
FS_RETENTION_DAYS=${FS_RETENTION_DAYS:-90}
FS_DEVICE_TZ=${FS_DEVICE_TZ:-Asia/Shanghai}
ENV
	say "Wrote $DIR/.env with fresh secrets."
fi

say "Pulling images."
docker compose pull

say "Starting."
docker compose up -d

# Safe to run on an upgrade too: the script says so and stops when the owner is already there.
docker compose exec -T server pnpm seed

. ./.env
cat <<DONE

The console is at https://$FS_DOMAIN — the certificate takes a few seconds the first time.

What to type into a camera:
  server      $FS_PUBLIC_HOST
  port        ${FS_JT808_PORT:-8808}
  ftp user    fleetsight
  ftp pass    $FS_FTP_PASS

Add the camera's device number in Settings before it will be accepted.

What to type into a Teltonika tracker:
  server      $FS_PUBLIC_HOST
  port        ${FS_TELTONIKA_PORT:-5027}

Add the tracker's IMEI in Settings the same way.
DONE
