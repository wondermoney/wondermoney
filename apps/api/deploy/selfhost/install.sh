#!/bin/sh
# WonderMoney installer.
#
# Downloads the self-hosting files from a WonderMoney release, writes .env with fresh secrets,
# starts the stack with Docker Compose and waits for the API to answer.
#
#   sh install.sh                       # the latest release, into ./wondermoney
#   sh install.sh --yes                 # no questions, default addresses
#   sh install.sh --version 1.51.2       # a specific release
#   sh install.sh --dir /srv/wondermoney --app-url https://money.example.com \
#                 --api-url https://money.example.com
#
# Re-running it on an existing install never rewrites .env: it offers to upgrade instead, and
# only the WM_VERSION line changes when it does. It never installs Docker. Before it changes or
# pulls anything, it stops when the Postgres version .env selects can't open the database volume.
#
# Environment: WM_HEALTH_TIMEOUT (seconds to wait for the API, 180 by default) and WM_REPO
# (the GitHub repository to download from, for testing a fork).
#
# README.md, "Install", and https://docs.wonder.money/en/docs/self-hosting/install document it.
set -eu

REPO=${WM_REPO:-wondermoney/wondermoney}
HEALTH_TIMEOUT=${WM_HEALTH_TIMEOUT:-180}

DEFAULT_APP_URL=http://localhost:3000
DEFAULT_API_URL=http://localhost:3001
DEFAULT_DIR=./wondermoney

VERSION=latest
VERSION_GIVEN=0
DIR=
YES=0
APP_URL=
API_URL=
SOURCE=
UPGRADE=0
DOCS_PG=https://docs.wonder.money/en/docs/self-hosting/upgrade-and-backup#postgres-16-and-18
DOCS_PG_MOVE=https://docs.wonder.money/en/docs/self-hosting/upgrade-and-backup#move-to-postgres-18

say() {
  printf '%s\n' "$*"
}

die() {
  printf 'install.sh: %s\n' "$1" >&2
  shift
  die_lines "$@"
}

# The rest of a message whose first line is out already.
die_lines() {
  for line in "$@"; do
    if [ -n "$line" ]; then
      printf '  %s\n' "$line" >&2
    else
      printf '\n' >&2
    fi
  done
  exit 1
}

usage() {
  cat <<'EOF'
WonderMoney installer

Usage: sh install.sh [options]

  --version <tag>   Release to install, e.g. 1.51.2 or v1.51.2 (default: the latest release)
  --dir <path>      Where to install (default: ./wondermoney)
  --yes             No questions: default addresses, and upgrade an existing install
  --app-url <url>   Address of the web app (default: http://localhost:3000)
  --api-url <url>   Address of the API (default: http://localhost:3001)
  --source <dir>    Copy the files from this checkout instead of a release (development, CI)
  -h, --help        Show this help

It writes .env with fresh secrets, starts the stack and waits for the API health endpoint.
Re-running it never rewrites .env; it offers to upgrade to the latest release instead.
It stops, changing nothing, when the Postgres version .env selects can't open the database
volume, and says what to change.
EOF
}

# ─── Arguments ────────────────────────────────────────────────────────────────

while [ $# -gt 0 ]; do
  case "$1" in
    --version | --dir | --app-url | --api-url | --source)
      [ $# -ge 2 ] || die "$1 needs a value." "Run with --help to see the options."
      opt=$1
      value=$2
      shift 2
      ;;
    --version=* | --dir=* | --app-url=* | --api-url=* | --source=*)
      opt=${1%%=*}
      value=${1#*=}
      shift
      ;;
    --yes)
      YES=1
      shift
      continue
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1" "Run with --help to see the options."
      ;;
  esac

  case "$opt" in
    --version)
      VERSION=$value
      VERSION_GIVEN=1
      ;;
    --dir) DIR=$value ;;
    --app-url) APP_URL=$value ;;
    --api-url) API_URL=$value ;;
    --source) SOURCE=$value ;;
  esac
done

[ -n "$VERSION" ] || die "--version needs a value."
[ -n "$DIR" ] || DIR=$DEFAULT_DIR

# ─── What the installer needs ─────────────────────────────────────────────────

command -v curl >/dev/null 2>&1 || die "curl is required and was not found." \
  "Debian/Ubuntu:  apt-get install curl" \
  "Fedora/RHEL:    dnf install curl" \
  "macOS:          brew install curl"

if ! command -v docker >/dev/null 2>&1; then
  die "Docker is required and was not found." \
    "Install Docker Engine with the Compose plugin: https://docs.docker.com/engine/install/" \
    "The installer does not install Docker for you."
fi

if ! docker compose version >/dev/null 2>&1; then
  die "The Docker Compose plugin is required (the 'docker compose' command)." \
    "Install it: https://docs.docker.com/compose/install/linux/" \
    "Check with: docker compose version"
fi

if ! docker info >/dev/null 2>&1; then
  die "Docker is installed but its daemon is not reachable." \
    "Start Docker (systemctl start docker) and make sure this user may use it (the docker group)."
fi

command -v openssl >/dev/null 2>&1 || die "openssl is required to generate the secrets." \
  "Debian/Ubuntu:  apt-get install openssl" \
  "Fedora/RHEL:    dnf install openssl" \
  "macOS:          brew install openssl"

# ─── Helpers ──────────────────────────────────────────────────────────────────

env_value() { # key file
  sed -n "s/^$1=//p" "$2" | tail -n 1
}

compose() {
  (cd "$DIR" && docker compose "$@")
}

# `curl ... | sh` leaves stdin as the pipe, so fall back to the terminal when there is one.
can_prompt() {
  [ -t 0 ] && return 0
  ( : </dev/tty ) 2>/dev/null
}

read_answer() {
  if [ -t 0 ]; then
    IFS= read -r answer || answer=
  else
    IFS= read -r answer </dev/tty || answer=
  fi
}

wait_for_health() {
  port=$(env_value API_PORT "$DIR/.env")
  [ -n "$port" ] || port=3001
  bind=$(env_value BIND_ADDRESS "$DIR/.env")
  host=127.0.0.1
  if [ -n "$bind" ]; then
    case "$bind" in
      0.0.0.0 | '::') ;;
      *:*) host="[$bind]" ;;
      *) host=$bind ;;
    esac
  fi
  url="http://$host:$port/v1/health"

  printf 'Waiting for the API at %s ' "$url"
  deadline=$(($(date +%s) + HEALTH_TIMEOUT))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if curl -fsS -o /dev/null --connect-timeout 2 --max-time 5 "$url" 2>/dev/null; then
      printf 'ok\n'
      return 0
    fi
    printf '.'
    sleep 3
  done
  printf '\n'

  printf 'The API did not answer within %s seconds.\n' "$HEALTH_TIMEOUT" >&2
  compose ps >&2 || true
  printf 'Last lines of the API log:\n' >&2
  compose logs --tail 40 api >&2 || true
  die "Giving up." "Once the cause is fixed, run: cd $DIR && docker compose up -d"
}

print_summary() {
  installed=$(env_value WM_VERSION "$DIR/.env")
  [ -n "$installed" ] || installed=latest
  app_url=$(env_value APP_URL "$DIR/.env")
  api_url=$(env_value API_URL "$DIR/.env")

  say ""
  say "WonderMoney $installed is running in $DIR."
  say ""
  say "  Web app:  $app_url"
  say "  API:      $api_url"
  say ""
  say "Create your account at $app_url."
  say "Logs:   cd $DIR && docker compose logs -f api"
  if [ -f "$DIR/install.sh" ]; then
    say "Update: cd $DIR && ./install.sh --dir ."
  else
    say "Update: download install.sh from the latest release and run it with --dir $DIR"
  fi
  say ""

  if [ "$app_url" = "$api_url" ]; then
    case "$app_url" in
      http://localhost* | http://127.0.0.1* | 'http://[::1]'*) ;;
      *)
        say "The web app and the API share one address: to serve both on it with HTTPS, add"
        say "proxy to COMPOSE_PROFILES in $DIR/.env and run docker compose up -d (README.md, HTTPS)."
        ;;
    esac
  fi
}

# ─── The Postgres data volume ─────────────────────────────────────────────────

# A Postgres major version can't open a data directory another one created. docker-compose.yml
# runs the postgres image POSTGRES_IMAGE_TAG names (16-alpine when unset) with the volume at
# POSTGRES_DATA_PATH: up to 17 the data is the volume itself, with PG_VERSION at its top; from 18
# it is <major>/docker below it. Installs from before Postgres 18 have neither line in .env and
# stay on 16; .env.example gives new installs 18. This installer never adds them to a .env.

# Replaces ${KEY:-default} for the two Postgres settings as Compose does: the environment, then
# the .env file, then the default.
resolve_pg() { # text env-file
  out=$1
  for key in POSTGRES_IMAGE_TAG POSTGRES_DATA_PATH; do
    case "$out" in *"\${$key"*) ;; *) continue ;; esac
    eval "value=\${$key:-}"
    if [ -z "$value" ] && [ -f "$2" ]; then
      value=$(env_value "$key" "$2")
    fi
    if [ -z "$value" ]; then
      value=$(printf '%s\n' "$out" | sed -n "s|.*\${$key:-\([^}]*\)}.*|\1|p")
    fi
    out=$(printf '%s\n' "$out" | sed "s|\${${key}[^}]*}|$value|")
  done
  printf '%s\n' "$out"
}

# The postgres service's image and data mount in a compose file, as written there.
compose_pg_line() { # compose-file image|mount
  awk -v want="$2" '
    /^  postgres:[[:space:]]*$/ { in_pg = 1; next }
    in_pg && /^  [^ ]/ { exit }
    in_pg && want == "image" && /^    image:/ {
      sub(/^    image:[[:space:]]*/, ""); gsub(/["\047]/, ""); print; exit
    }
    in_pg && want == "mount" && /^      - *["\047]?postgres-data:/ {
      sub(/^.*postgres-data:/, ""); gsub(/["\047]/, ""); print; exit
    }
  ' "$1"
}

pg_major_of_image() { # image
  printf '%s\n' "$1" | sed -n 's/.*postgres:\([0-9][0-9]*\).*/\1/p'
}

# Where Compose takes the project name from: the environment or .env, then the compose file's
# name:, then the directory's name.
project_name() { # compose-file env-file
  if [ -n "${COMPOSE_PROJECT_NAME:-}" ]; then
    printf '%s\n' "$COMPOSE_PROJECT_NAME"
    return
  fi
  if [ -f "$2" ]; then
    name=$(env_value COMPOSE_PROJECT_NAME "$2")
    if [ -n "$name" ]; then
      printf '%s\n' "$name"
      return
    fi
  fi
  name=$(sed -n 's/^name:[[:space:]]*//p' "$1" | head -n 1 | tr -d "\"' ")
  if [ -n "$name" ]; then
    printf '%s\n' "$name"
    return
  fi
  basename "$DIR" | tr '[:upper:]' '[:lower:]'
}

# The install's postgres-data volume: by Compose's labels, and by name for one Compose did not
# create.
postgres_volumes() { # project
  {
    docker volume ls -q --filter "label=com.docker.compose.project=$1" \
      --filter "label=com.docker.compose.volume=postgres-data" 2>/dev/null || true
    if docker volume inspect "$1_postgres-data" >/dev/null 2>&1; then
      printf '%s\n' "$1_postgres-data"
    fi
  } | sort -u
}

# Stops, before anything changes, when the Postgres version the settings select can't open the
# database in the volume, or when the two settings don't match each other. --yes does not skip
# it: the database would not start.
check_postgres_volume() { # compose-file-to-run env-file
  image=$(resolve_pg "$(compose_pg_line "$1" image)" "$2")
  mount=$(resolve_pg "$(compose_pg_line "$1" mount)" "$2")
  major=$(pg_major_of_image "$image")
  [ -n "$major" ] || return 0

  if [ -f "$DIR/.env" ]; then
    where="$DIR/.env"
  else
    where="the new .env"
  fi

  case "$mount" in
    '') ;;
    /var/lib/postgresql | /var/lib/postgresql/)
      [ "$major" -ge 18 ] || die "$where runs Postgres $major with POSTGRES_DATA_PATH=$mount, which is for Postgres 18." \
        "Set POSTGRES_IMAGE_TAG and POSTGRES_DATA_PATH together: both for 18, or neither for 16." \
        "Nothing was changed or pulled. See \"Postgres 16 and 18\": $DOCS_PG"
      ;;
    *)
      [ "$major" -lt 18 ] || die "$where runs Postgres $major with the volume at $mount, where Postgres $major can't start." \
        "Set POSTGRES_IMAGE_TAG and POSTGRES_DATA_PATH together: POSTGRES_DATA_PATH=/var/lib/postgresql for 18." \
        "Nothing was changed or pulled. See \"Postgres 16 and 18\": $DOCS_PG"
      ;;
  esac

  # Reading the volume takes a container: an image already here when there is one.
  reader=
  for candidate in "$image" postgres:16-alpine postgres:18-alpine; do
    if docker image inspect "$candidate" >/dev/null 2>&1; then
      reader=$candidate
      break
    fi
  done
  [ -n "$reader" ] || reader=$image

  for volume in $(postgres_volumes "$(project_name "$1" "$2")"); do
    found=$(docker run --rm --network none --entrypoint sh -v "$volume:/volume:ro" "$reader" -c '
      for f in /volume/PG_VERSION /volume/*/docker/PG_VERSION; do
        [ -f "$f" ] && head -n 1 "$f"
      done
      true
    ') || die "Could not read the database volume $volume to check its Postgres version." \
      "Nothing was changed. See the output above, or check it by hand:" \
      "docker run --rm -v $volume:/volume:ro $reader ls /volume"
    for version in $found; do
      [ "$version" = "$major" ] || postgres_mismatch "$volume" "$version" "$major" "$where"
    done
  done
}

postgres_mismatch() { # volume volume-major selected-major where
  if [ "$2" -gt "$3" ]; then
    # E.g. a database already on 18, and a .env without the two lines.
    if [ "$2" -ge 18 ]; then
      path=/var/lib/postgresql
    else
      path=/var/lib/postgresql/data
    fi
    die "The database in volume $1 is Postgres $2, and $4 selects Postgres $3, which can't open it." \
      "Nothing was changed or pulled. Set the version the data is in, in $DIR/.env:" \
      "" \
      "  POSTGRES_IMAGE_TAG=$2-alpine" \
      "  POSTGRES_DATA_PATH=$path" \
      "" \
      "then run this again. See \"Postgres 16 and 18\": $DOCS_PG"
  fi

  if [ ! -f "$DIR/.env" ]; then
    # A new install, and a volume an earlier one left under the same project name.
    die "Volume $1 holds a Postgres $2 database that an earlier install left, and a new install" \
      "runs Postgres $3, which can't open it. Nothing was changed or pulled." \
      "" \
      "To use that data, put the earlier install's .env in $DIR (its keys decrypt the data) and run this again." \
      "To start afresh, delete it for good: docker volume rm $1"
  fi

  die "$4 selects Postgres $3 (POSTGRES_IMAGE_TAG), and the database in volume $1 is" \
    "Postgres $2, which Postgres $3 can't open. Nothing was changed or pulled." \
    "" \
    "To stay on Postgres $2, remove POSTGRES_IMAGE_TAG and POSTGRES_DATA_PATH from $DIR/.env and" \
    "run this again. To move to $3, do that first, then follow \"Move to Postgres 18\": $DOCS_PG_MOVE"
}

# ─── Which release ────────────────────────────────────────────────────────────

# 1.51.2 and v1.51.2 both mean the tag v1.51.2 and the image tag 1.51.2.
strip_v() {
  case "$1" in
    v*) printf '%s\n' "${1#v}" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# Follows the redirect of /releases/latest, which needs no token and no API rate limit.
latest_tag() {
  headers=$(curl -fsSI "https://github.com/$REPO/releases/latest") ||
    die "Could not reach GitHub to find the latest release." \
      "Pass --version to install a specific one, e.g. --version 1.51.2."
  location=$(printf '%s\n' "$headers" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p' | tail -n 1)
  case "$location" in
    */tag/*) printf '%s\n' "${location##*/tag/}" ;;
    *) die "Could not find the latest WonderMoney release." \
      "Pass --version to install a specific one, e.g. --version 1.51.2." ;;
  esac
}

if [ "$VERSION" = latest ]; then
  TAG=$(latest_tag)
  VERSION=$(strip_v "$TAG")
else
  VERSION=$(strip_v "$VERSION")
  TAG="v$VERSION"
fi

mkdir -p "$DIR" || die "Could not create $DIR."
DIR=$(cd "$DIR" && pwd)

# ─── An existing install ──────────────────────────────────────────────────────

if [ -f "$DIR/.env" ] && [ -f "$DIR/docker-compose.yml" ]; then
  current=$(env_value WM_VERSION "$DIR/.env")
  [ -n "$current" ] || current=latest

  # `latest` on an install that asked for the latest release is not an upgrade.
  if [ "$current" = "$VERSION" ] || { [ "$current" = latest ] && [ "$VERSION_GIVEN" -eq 0 ]; }; then
    say "WonderMoney $current is already installed in $DIR."
    check_postgres_volume "$DIR/docker-compose.yml" "$DIR/.env"
    say "Making sure it is running..."
    compose up -d || die "docker compose up -d failed." \
      "See the output above; docker compose ps and docker compose logs show what happened."
    wait_for_health
    print_summary
    exit 0
  fi

  if [ "$YES" -ne 1 ]; then
    can_prompt || die "WonderMoney $current is installed in $DIR." \
      "Run with --yes to upgrade to $VERSION, or answer the question in a terminal."
    printf 'WonderMoney %s is installed in %s. Upgrade to %s? [y/N]: ' \
      "$current" "$DIR" "$VERSION" >&2
    answer=
    read_answer
    case "$answer" in
      y | Y | yes | YES) ;;
      *)
        say "Left as it was."
        exit 0
        ;;
    esac
  fi

  say "Upgrading WonderMoney $current to $VERSION in $DIR."
  UPGRADE=1
fi

# ─── The addresses ────────────────────────────────────────────────────────────

ask() { # label default
  can_prompt || die "No terminal to ask for the $1." \
    "Pass --app-url and --api-url, or --yes for the defaults."
  printf '%s [%s]: ' "$1" "$2" >&2
  answer=
  read_answer
  [ -n "$answer" ] || answer=$2
  printf '%s\n' "$answer"
}

normalize_url() { # url label
  case "$1" in
    *[[:space:]]*) die "The $2 contains a space: $1" ;;
    http://?* | https://?*) ;;
    *) die "Not an address: $1" "The $2 must start with http:// or https://." ;;
  esac
  url=$1
  while [ "${url%/}" != "$url" ]; do url=${url%/}; done
  printf '%s\n' "$url"
}

if [ ! -f "$DIR/.env" ]; then
  if [ -z "$APP_URL" ]; then
    if [ "$YES" -eq 1 ]; then
      APP_URL=$DEFAULT_APP_URL
    else
      APP_URL=$(ask "Web app address" "$DEFAULT_APP_URL")
    fi
  fi
  APP_URL=$(normalize_url "$APP_URL" "web app address")

  if [ -z "$API_URL" ]; then
    if [ "$YES" -eq 1 ]; then
      API_URL=$DEFAULT_API_URL
    else
      API_URL=$(ask "API address" "$DEFAULT_API_URL")
    fi
  fi
  API_URL=$(normalize_url "$API_URL" "API address")
fi

# ─── The files, from the release tag ──────────────────────────────────────────

tmp=$(mktemp -d "${TMPDIR:-/tmp}/wondermoney-install.XXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

base="https://raw.githubusercontent.com/$REPO/$TAG/apps/api/deploy/selfhost"
if [ -n "$SOURCE" ]; then
  say "Using the files in $SOURCE instead of the $TAG release."
else
  say "Downloading the self-hosting files from the $TAG release..."
fi

for file in docker-compose.yml .env.example generate-env.sh install.sh; do
  if [ -n "$SOURCE" ]; then
    [ -f "$SOURCE/$file" ] || die "$SOURCE/$file is missing."
    cp "$SOURCE/$file" "$tmp/$file"
  else
    curl -fsSL "$base/$file" -o "$tmp/$file" ||
      die "Could not download $file from $base" \
        "Check that the release $TAG exists, or pass another --version."
  fi
done

# The script of the optional backup services, for the releases whose compose file has them.
if grep -q 'backup/backup.sh' "$tmp/docker-compose.yml"; then
  mkdir -p "$tmp/backup"
  if [ -n "$SOURCE" ]; then
    [ -f "$SOURCE/backup/backup.sh" ] || die "$SOURCE/backup/backup.sh is missing."
    cp "$SOURCE/backup/backup.sh" "$tmp/backup/backup.sh"
  else
    curl -fsSL "$base/backup/backup.sh" -o "$tmp/backup/backup.sh" ||
      die "Could not download backup/backup.sh from $base" \
        "Check that the release $TAG exists, or pass another --version."
  fi
fi

# Nothing in $DIR has changed so far, and nothing was pulled.
if [ -f "$DIR/.env" ]; then
  check_postgres_volume "$tmp/docker-compose.yml" "$DIR/.env"
else
  check_postgres_volume "$tmp/docker-compose.yml" "$tmp/.env.example"
fi

mkdir -p "$DIR"
cp "$tmp/docker-compose.yml" "$tmp/.env.example" "$tmp/generate-env.sh" "$DIR/"
chmod +x "$DIR/generate-env.sh"
if [ -f "$tmp/backup/backup.sh" ]; then
  mkdir -p "$DIR/backup"
  cp "$tmp/backup/backup.sh" "$DIR/backup/backup.sh"
  chmod +x "$DIR/backup/backup.sh"
fi

# Keep the release's installer beside the install, so the update line in the summary works and
# the next update runs this release's checks, not those of the first install. Renamed into
# place: the running script may be that file, and sh reads it as it goes.
cp "$tmp/install.sh" "$DIR/.install.sh.$$"
chmod +x "$DIR/.install.sh.$$"
mv "$DIR/.install.sh.$$" "$DIR/install.sh"

# ─── .env ─────────────────────────────────────────────────────────────────────

# Replaces one KEY= line, leaving every other line and the file's mode alone. Used for
# WM_VERSION on an upgrade, so .env is never regenerated: new secrets would end existing
# sessions and make stored bank credentials unreadable.
set_env() { # key value file
  tmpfile="$3.tmp.$$"
  awk -v key="$1" -v value="$2" '
    $0 ~ "^" key "=" { print key "=" value; found = 1; next }
    { print }
    END { if (!found) print key "=" value }
  ' "$3" >"$tmpfile"
  chmod 600 "$tmpfile"
  mv "$tmpfile" "$3"
}

if [ ! -f "$DIR/.env" ]; then
  say "Generating .env with fresh secrets..."
  (cd "$DIR" && sh ./generate-env.sh) || die "generate-env.sh failed."
  set_env APP_URL "$APP_URL" "$DIR/.env"
  set_env API_URL "$API_URL" "$DIR/.env"
fi
set_env WM_VERSION "$VERSION" "$DIR/.env"

# ─── Start and wait ───────────────────────────────────────────────────────────

if [ "$UPGRADE" -eq 1 ]; then
  say "Pulling WonderMoney $VERSION..."
  compose pull || die "docker compose pull failed." \
    "Check that the release $VERSION published its images, and the output above."
fi

say "Starting WonderMoney $VERSION (the first start pulls the images)..."
compose up -d || die "docker compose up -d failed." \
  "See the output above; docker compose ps and docker compose logs show what happened."

wait_for_health
print_summary
