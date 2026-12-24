#!/bin/sh
# One command on a fresh Debian or Ubuntu box: Docker, the compose file, secrets, TLS.
# curl -fsSL https://get.routly.app | sh -- and answer two questions (the host is not live yet).
#
# Run again to upgrade: it keeps the .env and data volume it wrote the first time, updates the
# database role from .env, attempts a database dump, and pulls the selected image tags.
set -eu

umask 077
DIR=${FS_DIR:-/opt/routly}
VERSION=${FS_VERSION:-v0.4.0}
RAW=${FS_RAW:-https://raw.githubusercontent.com/assettrackhq/routly/$VERSION/deploy}
CR=$(printf '\r')

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

case $VERSION in
v[0-9]*) ;;
*) die "FS_VERSION must be a release tag such as v0.4.0" ;;
esac
IMAGE_TAG=${VERSION#v}
FS_TAG=${FS_TAG:-$IMAGE_TAG}
FS_GATEWAY_TAG=${FS_GATEWAY_TAG:-$IMAGE_TAG}

[ "$(id -u)" = 0 ] || die "run this as root: sudo sh install.sh"

# Asking is only possible when a terminal is attached. Piped into sh, the two answers have to
# arrive as environment variables, so say that instead of reading the script itself as input.
ask() {
	key=$1 label=$2
	case $key in
	FS_DOMAIN) current=${FS_DOMAIN:-} ;;
	FS_ACME_EMAIL) current=${FS_ACME_EMAIL:-} ;;
	*) current= ;;
	esac
	[ -n "$current" ] && return 0
	[ -t 0 ] || die "$key is not set. Run: FS_DOMAIN=... FS_ACME_EMAIL=... sh -c \"\$(curl -fsSL https://get.routly.app)\""
	printf '%s: ' "$label"
	read -r answer
	[ -n "$answer" ] || die "$key cannot be empty"
	case $key in
	FS_DOMAIN) FS_DOMAIN=$answer ;;
	FS_ACME_EMAIL) FS_ACME_EMAIL=$answer ;;
	esac
}

# Decodes the inside of a double-quoted .env value the way the compose env_file reader does.
env_decode_double() {
	rest=$1
	out=
	while [ -n "$rest" ]; do
		char=${rest%"${rest#?}"}
		rest=${rest#?}
		case $char in
		\\)
			next=${rest%"${rest#?}"}
			if [ -n "$rest" ]; then rest=${rest#?}; fi
			case $next in
			n) out="$out
" ;;
			r) out="$out$CR" ;;
			t) out="$out	" ;;
			*) out=$out$next ;;
			esac
			;;
		'$')
			case $rest in
			'$'*) out="$out\$"; rest=${rest#?} ;;
			*) out="$out\$" ;;
			esac
			;;
		*) out=$out$char ;;
		esac
	done
	printf '%s' "$out"
}

# Reads one value from .env without executing it: a key/value parse of the syntax compose's
# env_file reader accepts. No eval, no dot: shell syntax in a password stays a string.
env_get() {
	key=$1
	[ -f .env ] || return 0
	value=
	while IFS= read -r line || [ -n "$line" ]; do
		line=${line%"$CR"}
		case $line in
		''|'#'*) continue ;;
		*=*) ;;
		*) continue ;;
		esac
		name=${line%%=*}
		name=$(printf '%s' "$name" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
		[ "$name" = "$key" ] || continue
		raw=${line#*=}
		raw=$(printf '%s' "$raw" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
		case $raw in
		\'*\')
			raw=${raw#\'}
			raw=${raw%\'}
			value=$raw
			;;
		\"*\")
			raw=${raw#\"}
			raw=${raw%\"}
			value=$(env_decode_double "$raw")
			;;
		*)
			value=$(printf '%s' "$raw" | sed 's/[[:space:]]#.*$//;s/[[:space:]]*$//')
			;;
		esac
	done < .env
	printf '%s' "$value"
}

# Quotes a value so both compose and env_get read it back unchanged. Single quotes keep every
# character literal; a value with a single quote uses double quotes and compose's escapes, which
# env_get decodes on the way back in. The file is never sourced as shell.
env_quote() {
	value=$1
	case $value in
	*"$CR"*|*'
'*) die "a value for .env cannot contain a newline" ;;
	esac
	case $value in
	*"'"*)
		escaped=$(printf '%s' "$value" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/\$\$/g')
		printf '"%s"' "$escaped"
		;;
	*)
		printf "'%s'" "$value"
		;;
	esac
}

env_line() {
	printf '%s=' "$1"
	env_quote "$2"
	printf '\n'
}

# Replaces one key without interpreting the rest of the file. cat keeps the existing .env inode
# and mode; the final chmod below also covers a file an older installer left more permissive.
env_set() {
	key=$1
	sed "/^[[:space:]]*$key=/d" .env > .env.new
	# sed keeps a missing final newline, which would join the new line to the operator's last one.
	[ -z "$(tail -c 1 .env.new)" ] || printf '\n' >> .env.new
	env_line "$key" "$2" >> .env.new
	cat .env.new > .env
	rm .env.new
}

if ! command -v docker >/dev/null 2>&1; then
	say "Installing Docker."
	curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "this Docker has no compose plugin; install docker-compose-plugin"

mkdir -p "$DIR"
cd "$DIR"

say "Downloading the deploy files from $VERSION."
curl -fsSL "$RAW/compose.yaml" -o compose.yaml.new
curl -fsSL "$RAW/Caddyfile" -o Caddyfile.new
curl -fsSL "$RAW/postgres-init.sh" -o postgres-init.sh.new
mv compose.yaml.new compose.yaml
mv Caddyfile.new Caddyfile
mv postgres-init.sh.new postgres-init.sh
# The init script runs as postgres, and Caddy and compose read their files as other users too.
# chmod also repairs files an older installer downloaded under its secret-safe umask.
chmod 0644 compose.yaml Caddyfile postgres-init.sh

if [ -f .env ]; then
	upgrade=yes
	say "Keeping the .env already here."
	if [ -z "$(env_get FS_DB_APP_PASSWORD)" ]; then
		say "Adding FS_DB_APP_PASSWORD to .env for the server's database role."
		umask 077
		app_password=$(openssl rand -hex 24)
		{
			printf '\n'
			env_line FS_DB_APP_PASSWORD "$app_password"
		} >> .env
	fi
else
	ask FS_DOMAIN "The name the console will be opened at (fleet.example.com)"
	ask FS_ACME_EMAIL "An email for the certificate"
	# The cameras dial the same name unless someone says otherwise. It has to resolve to this
	# box: a camera keeps the address it was given until the cab is opened again.
	FS_PUBLIC_HOST=${FS_PUBLIC_HOST:-$FS_DOMAIN}

	umask 077
	{
		env_line FS_DOMAIN "$FS_DOMAIN"
		env_line FS_ACME_EMAIL "$FS_ACME_EMAIL"
		env_line FS_PUBLIC_HOST "$FS_PUBLIC_HOST"
		env_line FS_INGEST_SECRET "$(openssl rand -hex 32)"
		env_line FS_GATEWAY_TOKEN "$(openssl rand -hex 32)"
		env_line FS_SECRET_KEY "$(openssl rand -hex 32)"
		env_line FS_FTP_PASS "$(openssl rand -hex 16)"
		env_line FS_DB_PASSWORD "$(openssl rand -hex 24)"
		env_line FS_DB_APP_PASSWORD "$(openssl rand -hex 24)"
		env_line FS_RETENTION_DAYS "${FS_RETENTION_DAYS:-90}"
		env_line FS_DEVICE_TZ "${FS_DEVICE_TZ:-Asia/Shanghai}"
	} > .env
	say "Wrote $DIR/.env with fresh secrets."
	upgrade=no
fi

# A rerun selects this release even when an older .env had no tag (or had another one).
env_set FS_TAG "$FS_TAG"
env_set FS_GATEWAY_TAG "$FS_GATEWAY_TAG"

# An existing file keeps its mode when an upgrade reopens it; all of the secrets live here.
chmod 600 .env

# The server migrates on start, so preserve the pre-migration database before any container is
# restarted. A stopped Postgres is started first so its database can still be dumped; when
# Postgres cannot start or the dump fails, the warning is loud but does not strand an install
# whose database is already down.
if [ "$upgrade" = yes ]; then
	backup="routly-pre-upgrade-$(date -u +%Y%m%dT%H%M%SZ).dump"
	dumped=no
	can_dump=yes
	if ! docker compose ps --status running --services | grep -qx postgres; then
		say "Starting Postgres to take the pre-upgrade dump."
		docker compose up -d --wait postgres || can_dump=no
	fi
	if [ "$can_dump" = yes ]; then
		say "Taking the pre-upgrade database dump $DIR/$backup."
		if docker compose exec -T postgres pg_dump -U routly -Fc routly > "$backup"; then
			say "Pre-upgrade dump complete: $DIR/$backup"
			dumped=yes
		fi
	fi
	if [ "$dumped" = no ]; then
		rm -f "$backup"
		say "WARNING: the pre-upgrade dump failed; continuing without it."
	fi
fi

say "Pulling server tag $FS_TAG and gateway tag $FS_GATEWAY_TAG."
docker compose pull

say "Starting the database."
docker compose up -d --wait postgres

# Safe on a fresh cluster and on an existing one: creates routly_app if missing, updates its
# password from FS_DB_APP_PASSWORD in .env, and moves an older install's objects to it.
docker compose exec -T postgres sh /usr/local/bin/routly-app-role

say "Starting."
docker compose up -d

# Safe to run on an upgrade too: the script says so and stops when the owner is already there.
docker compose exec -T server pnpm seed

domain=$(env_get FS_DOMAIN)
public_host=$(env_get FS_PUBLIC_HOST)
ftp_user=$(env_get FS_FTP_USER)
ftp_port=$(env_get FS_FTP_PORT)
ftp_pass=$(env_get FS_FTP_PASS)
jt808_port=$(env_get FS_JT808_PORT)
teltonika_port=$(env_get FS_TELTONIKA_PORT)
[ -n "$domain" ] || die "FS_DOMAIN is missing from .env"
[ -n "$public_host" ] || public_host=$domain
cat <<DONE

The console is at https://$domain — the certificate takes a few seconds the first time.

What to type into a camera:
  server      $public_host
  port        ${jt808_port:-8808} (a Teltonika tracker: ${teltonika_port:-5027})
  ftp port    ${ftp_port:-8821}
  ftp user    ${ftp_user:-routly}
  ftp pass    $ftp_pass

Add the camera's device number in Settings before it will be accepted.
DONE
