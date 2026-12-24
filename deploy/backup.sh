#!/usr/bin/env bash
# Backup one compose installation. BACKUP_DEST is an rclone remote:path or an absolute path on a
# separately mounted filesystem; a path on the installation's own filesystem is not an off-host copy.
set -eu
set -o pipefail
umask 077

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
usage() {
	cat <<'EOF'
Usage: backup.sh

Back up the Routly database, media volume and environment, then prune old backups.
The gateway and server stop briefly for a consistent database dump, media archive and env copy.

Usage: backup.sh --prune-partials
Remove every timestamp-named remote .partial directory without inspecting its contents.
Never run this during an active backup; it deletes the upload in progress.

Required environment:
  BACKUP_DEST       rclone remote:path, or an absolute path on a separate filesystem

Optional environment:
  BACKUP_KEEP_DAYS  days of timestamped backups to retain (default: 14)
  BACKUP_WORK_DIR   local parent for temporary staging (default: /tmp)
  ROUTLY_DIR        installation directory (default: FS_DIR or /opt/routly)
  ROUTLY_ENV        environment file (default: ROUTLY_DIR/.env)
  ROUTLY_COMPOSE_FILE  compose file (default: ROUTLY_DIR/compose.yaml)
  ROUTLY_DB_SERVICE    compose database service (default: postgres)
  ROUTLY_DB_USER       database superuser for dumping (default: routly)
  ROUTLY_DB_NAME       database name (default: routly)
  ROUTLY_MEDIA_SERVICE compose media service (default: server)
EOF
}

case ${1:-} in
-m|--prune-partials)
	[ -n "${BACKUP_DEST:-}" ] || die 'set BACKUP_DEST to the remote to prune'
	command -v rclone >/dev/null 2>&1 || die 'rclone is required for --prune-partials'
	rclone lsf --dirs-only "$BACKUP_DEST" | while IFS= read -r entry; do
		[[ $entry =~ ^routly-[0-9]{8}T[0-9]{6}Z\.partial/$ ]] || continue
		say "Removing incomplete ${entry%/}"
		rclone purge "$BACKUP_DEST/${entry%/}"
	done
	exit 0
	;;
-h|--help) usage; exit 0 ;;
'') ;;
*) die "unknown argument '$1' (try --help)" ;;
esac

BACKUP_DEST=${BACKUP_DEST:-}
[ -n "$BACKUP_DEST" ] || die 'set BACKUP_DEST to an off-host rclone remote:path or mounted path'
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
[[ $BACKUP_KEEP_DAYS =~ ^[1-9][0-9]*$ ]] || die 'BACKUP_KEEP_DAYS must be a positive integer'

ROUTLY_DIR=${ROUTLY_DIR:-${FS_DIR:-/opt/routly}}
ROUTLY_ENV=${ROUTLY_ENV:-$ROUTLY_DIR/.env}
ROUTLY_COMPOSE_FILE=${ROUTLY_COMPOSE_FILE:-$ROUTLY_DIR/compose.yaml}
BACKUP_WORK_DIR=${BACKUP_WORK_DIR:-${TMPDIR:-/tmp}}
db_service=${ROUTLY_DB_SERVICE:-postgres}
db_user=${ROUTLY_DB_USER:-routly}
db_name=${ROUTLY_DB_NAME:-routly}
media_service=${ROUTLY_MEDIA_SERVICE:-server}

[ -f "$ROUTLY_ENV" ] || die "environment file not found: $ROUTLY_ENV"
[ -f "$ROUTLY_COMPOSE_FILE" ] || die "compose file not found: $ROUTLY_COMPOSE_FILE"
command -v docker >/dev/null 2>&1 || die 'docker is not installed'
compose=(docker compose --env-file "$ROUTLY_ENV" -f "$ROUTLY_COMPOSE_FILE")

remote=false
case $BACKUP_DEST in
/*)
	[ "$BACKUP_DEST" != / ] || die 'BACKUP_DEST cannot be the filesystem root'
	mkdir -p "$BACKUP_DEST"
	# Device IDs catch the common mistakes: another directory on / and a bind mount of the same
	# disk. A network mount has a different device ID. The operator must still ensure it is off-host.
	destination_device=$(stat -c %d "$BACKUP_DEST")
	[ "$destination_device" != "$(stat -c %d "$ROUTLY_ENV")" ] ||
		die 'BACKUP_DEST is on the same filesystem as ROUTLY_ENV; use an off-host mount or rclone'
	[ "$destination_device" != "$("${compose[@]}" exec -T "$db_service" stat -c %d /var/lib/postgresql/data)" ] ||
		die 'BACKUP_DEST is on the same filesystem as the Postgres volume; use an off-host mount or rclone'
	[ "$destination_device" != "$("${compose[@]}" exec -T "$media_service" stat -c %d /media)" ] ||
		die 'BACKUP_DEST is on the same filesystem as the media volume; use an off-host mount or rclone'
	;;
*:*)
	remote=true
	command -v rclone >/dev/null 2>&1 || die 'rclone is required for a remote:path destination'
	;;
*) die 'BACKUP_DEST must be an absolute mounted path or an rclone remote:path' ;;
esac

backup_name=routly-$(date -u +%Y%m%dT%H%M%SZ)
cutoff_name=routly-$(date -u -d "$BACKUP_KEEP_DAYS days ago" +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_WORK_DIR"
work=$(mktemp -d "$BACKUP_WORK_DIR/routly-backup.XXXXXX")
stage=$work/$backup_name
mkdir "$stage"
media_stopped=false

# Keep a partial directory and remove it on failure. A completion marker is written last: an
# operator can discard every bundle that lacks it, on either a mounted or a remote destination.
# The remote payload moves from .partial to its final directory before the last, marking copy.
partial=$BACKUP_DEST/$backup_name.partial
cleanup() {
	status=$?
	trap - EXIT
	if $media_stopped; then
		if ! "${compose[@]}" start server gateway; then
			printf 'error: failed to restart server and gateway; run docker compose start server gateway\n' >&2
			[ "$status" -ne 0 ] || status=1
		fi
	fi
	rm -rf -- "$work"
	if ! $remote && [ -d "${partial:-}" ]; then rm -rf -- "$partial"; fi
	if [ "$status" -ne 0 ]; then
		printf 'error: Routly backup failed; inspect %s before removing any older backup\n' "$BACKUP_DEST" >&2
	fi
	exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

say 'Stopping server and gateway for a consistent database, media and environment snapshot.'
# Set this before stop: a partial stop also needs a best-effort restart from the exit trap.
media_stopped=true
"${compose[@]}" stop server gateway
say 'Dumping Postgres in custom format.'
"${compose[@]}" exec -T "$db_service" pg_dump -U "$db_user" -Fc "$db_name" > "$stage/routly.dump"
"${compose[@]}" run --rm --no-deps -T --entrypoint tar "$media_service" \
	-C /media -cf - . > "$stage/media.tar"
cp "$ROUTLY_ENV" "$stage/routly.env"
"${compose[@]}" start server gateway
media_stopped=false

if $remote; then
	rclone copy "$stage" "$partial"
	rclone check --one-way "$stage" "$partial"
	rclone copy "$partial" "$BACKUP_DEST/$backup_name"
	rclone check --one-way "$stage" "$BACKUP_DEST/$backup_name"
	: > "$stage/COMPLETE"
	rclone copyto "$stage/COMPLETE" "$BACKUP_DEST/$backup_name/COMPLETE"
	rclone purge "$partial"
else
	[ ! -e "$BACKUP_DEST/$backup_name" ] || die "backup already exists: $BACKUP_DEST/$backup_name"
	[ ! -e "$partial" ] || die "partial backup already exists: $partial"
	chmod 0755 "$stage"
	: > "$stage/COMPLETE"
	mkdir "$partial"
	cp -a --no-preserve=ownership,context,xattr "$stage/." "$partial/"
	cmp "$stage/routly.dump" "$partial/routly.dump" >/dev/null
	cmp "$stage/media.tar" "$partial/media.tar" >/dev/null
	cmp "$stage/routly.env" "$partial/routly.env" >/dev/null
	mv "$partial" "$BACKUP_DEST/$backup_name"
fi

# Names, rather than object mtimes, make age-based retention behave the same on disk and object
# storage. Only complete timestamp directories this script creates are eligible; .partial is not.
if $remote; then
	entries=$(rclone lsf --dirs-only "$BACKUP_DEST")
else
	entries=$(find "$BACKUP_DEST" -mindepth 1 -maxdepth 1 -type d -printf '%f/\n')
fi
while IFS= read -r entry; do
	[[ $entry =~ ^routly-[0-9]{8}T[0-9]{6}Z/$ ]] || continue
	name=${entry%/}
	[[ $name < $cutoff_name ]] || continue
	say "Pruning $name"
	if $remote; then
		rclone purge "$BACKUP_DEST/$name"
	else
		rm -rf -- "$BACKUP_DEST/$name"
	fi
done <<< "$entries"

say "Backup complete: $BACKUP_DEST/$backup_name"
