#!/usr/bin/env bash
# Build Distit here and deploy it to the server over ssh.
#
#   scripts/deploy.sh               build, upload, switch to the new release, restart
#   scripts/deploy.sh --setup       one-time server setup (runs deploy/setup-server.sh)
#   scripts/deploy.sh --pack-only   build and write the tarball locally, list its files
#
# Options:
#   --dirty        deploy even if the git tree has uncommitted changes
#   --skip-build   use the existing dist/ instead of running npm run build
#
# Settings come from the environment or from .deploy.env at the repo root (gitignored):
#   DEPLOY_HOST=ubuntu@<server IP>     required, except for --pack-only
#   DEPLOY_KEY=<path to ssh key>       optional; Windows paths like D:/keys/x.key work
#   DEPLOY_DOMAIN=distit.dpvinh.store  for --setup
#
# Runs from Git Bash on Windows or any Linux/macOS shell. Needs git, node/npm, tar, ssh, scp.
set -euo pipefail

REMOTE_BASE=/opt/distit
KEEP_RELEASES=5
HEALTH_URL=http://127.0.0.1:5180/api/auth/me

say() { printf '\n==> %s\n' "$*" >&2; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

MODE=deploy
DIRTY=0
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --setup) MODE=setup ;;
    --pack-only) MODE=pack ;;
    --dirty) DIRTY=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $arg (see --help)" ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
[ -f server.js ] && [ -f package.json ] || die "run from the Distit repo"

# .deploy.env fills in only what the environment does not already set.
if [ -f .deploy.env ]; then
  env_host="${DEPLOY_HOST:-}" env_key="${DEPLOY_KEY:-}" env_domain="${DEPLOY_DOMAIN:-}"
  # tr: tolerate CRLF line endings from Windows editors.
  eval "$(tr -d '\r' < .deploy.env)"
  DEPLOY_HOST="${env_host:-${DEPLOY_HOST:-}}"
  DEPLOY_KEY="${env_key:-${DEPLOY_KEY:-}}"
  DEPLOY_DOMAIN="${env_domain:-${DEPLOY_DOMAIN:-}}"
fi
DEPLOY_HOST="${DEPLOY_HOST:-}"
DEPLOY_KEY="${DEPLOY_KEY:-}"
DEPLOY_DOMAIN="${DEPLOY_DOMAIN:-distit.dpvinh.store}"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
if [ -n "$DEPLOY_KEY" ]; then
  [ -f "$DEPLOY_KEY" ] || die "DEPLOY_KEY file not found"
  SSH_OPTS+=(-i "$DEPLOY_KEY" -o IdentitiesOnly=yes)
fi

need_host() {
  [ -n "$DEPLOY_HOST" ] || die "DEPLOY_HOST is not set (e.g. ubuntu@<server IP>), in the environment or .deploy.env"
}
# shellcheck disable=SC2029 # the remote command is built here on purpose
remote() { ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "$@"; }
upload() { scp -q "${SSH_OPTS[@]}" "$@"; }

TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

# --- --setup ------------------------------------------------------------------------
if [ "$MODE" = setup ]; then
  need_host
  for f in setup-server.sh distit.env.example distit.service Caddyfile; do
    [ -f "deploy/$f" ] || die "missing deploy/$f"
  done
  say "Uploading deploy/ to $DEPLOY_HOST"
  remote_dir="$(remote 'mktemp -d /tmp/distit-setup.XXXXXX')"
  upload deploy/setup-server.sh deploy/distit.env.example deploy/distit.service deploy/Caddyfile \
    "$DEPLOY_HOST:$remote_dir/"
  say "Running setup-server.sh for $DEPLOY_DOMAIN (takes a few minutes)"
  status=0
  remote "sudo bash '$remote_dir/setup-server.sh' '$DEPLOY_DOMAIN'; s=\$?; rm -rf '$remote_dir'; exit \$s" || status=$?
  [ "$status" -eq 0 ] || die "server setup failed (exit $status)"
  exit 0
fi

# --- Build and pack -----------------------------------------------------------------
if [ "$MODE" = deploy ] && [ "$DIRTY" -eq 0 ] && [ -n "$(git status --porcelain)" ]; then
  die "the git tree has uncommitted changes; commit them or pass --dirty"
fi

SHA="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
[ -z "$(git status --porcelain 2>/dev/null)" ] || SHA="$SHA-dirty"
RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)-$SHA"

if [ "$SKIP_BUILD" -eq 1 ]; then
  say "Skipping build (using the existing dist/)"
else
  say "Building (npm run build)"
  npm run build
fi
[ -f dist/index.html ] || die "dist/index.html is missing; the build did not produce the app"

# What production needs: every top-level server module (*.js except build configs),
# the server folders, the built app and the package manifests.
PACK=()
for f in *.js; do
  case "$f" in
    *.config.js) ;;
    *) PACK+=("$f") ;;
  esac
done
for d in auth scripts dist; do
  [ -d "$d" ] && PACK+=("$d")
done
PACK+=(package.json package-lock.json)
for f in "${PACK[@]}"; do [ -e "$f" ] || die "missing $f"; done

TARBALL="$TMP_DIR/distit-$RELEASE_ID.tar.gz"
say "Packing release $RELEASE_ID"
# PACK names only the items above, so drawings/, data/, src/, .git and node_modules
# at the top level are never included; the excludes catch strays inside those items.
COPYFILE_DISABLE=1 tar -czf "$TARBALL" \
  --exclude=node_modules --exclude=.cache --exclude=.DS_Store --exclude=scripts/deploy.sh \
  "${PACK[@]}"
size="$(wc -c < "$TARBALL" | tr -d ' ')"
echo "Tarball: $((size / 1024)) KB, $(tar -tzf "$TARBALL" | wc -l | tr -d ' ') entries" >&2

if [ "$MODE" = pack ]; then
  KEEP="${TMPDIR:-/tmp}/distit-$RELEASE_ID.tar.gz"
  cp "$TARBALL" "$KEEP"
  tar -tzf "$KEEP"
  say "Wrote $KEEP"
  exit 0
fi

# --- Upload and switch --------------------------------------------------------------
need_host
REMOTE_TAR="/tmp/distit-$RELEASE_ID.tar.gz"

# The server-side steps go up as a file (not on stdin), so nothing they run, such as
# npm, can swallow the rest of the script.
cat > "$TMP_DIR/release.sh" <<'REMOTE'
set -euo pipefail
RELEASE_ID="$1" TARBALL="$2" BASE="$3" KEEP="$4" HEALTH_URL="$5"
REL="$BASE/releases/$RELEASE_ID"
say() { printf -- '--> %s\n' "$*"; }

[ -d "$BASE/releases" ] || { echo "$BASE/releases is missing; run scripts/deploy.sh --setup first" >&2; exit 1; }
command -v npm >/dev/null || { echo "npm is missing; run scripts/deploy.sh --setup first" >&2; exit 1; }

switched=0
fail() {
  echo "Deploy failed: $*" >&2
  if [ "$switched" -eq 1 ]; then
    if [ -n "${PREV:-}" ] && [ -d "$PREV" ]; then
      echo "Rolling back to $(basename "$PREV")" >&2
      ln -sfn "$PREV" "$BASE/current.new" && mv -Tf "$BASE/current.new" "$BASE/current"
      sudo systemctl restart distit || true
    else
      echo "No previous release to roll back to; stopping distit." >&2
      sudo systemctl stop distit || true
      rm -f "$BASE/current"
    fi
  fi
  echo "Last log lines:" >&2
  sudo journalctl -u distit -n 30 --no-pager >&2 || true
  rm -rf "$REL"
  rm -f "$TARBALL"
  exit 1
}

say "Extracting to $REL"
mkdir -p "$REL"
tar -xzf "$TARBALL" -C "$REL" --no-same-owner || fail "could not extract the tarball"
rm -f "$TARBALL"

say "npm ci --omit=dev"
(cd "$REL" && npm ci --omit=dev --no-audit --no-fund) || fail "npm ci failed"

# The service may only write under /var/lib/distit; the bg-removal model cache that
# server.js keeps in <code>/.cache goes there through this link.
ln -sfn /var/lib/distit/cache "$REL/.cache"

PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"
say "Switching current -> $RELEASE_ID"
ln -sfn "$REL" "$BASE/current.new"
mv -Tf "$BASE/current.new" "$BASE/current"
switched=1
sudo systemctl restart distit || fail "systemctl restart failed"

say "Waiting for the server"
ok=0
for _ in $(seq 1 20); do
  sleep 1
  # 200 when signed in, 401 when not: either way the server is up and answering.
  code="$(curl -sS -o /dev/null -w '%{http_code}' "$HEALTH_URL" 2>/dev/null || true)"
  if [ "$code" = 200 ] || [ "$code" = 401 ]; then ok=1; break; fi
done
[ "$ok" -eq 1 ] || fail "server did not answer $HEALTH_URL within 20 s (last status: ${code:-none})"

say "Pruning old releases (keeping $KEEP)"
current_target="$(readlink -f "$BASE/current")"
find "$BASE/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | head -n "-$KEEP" |
  while read -r old; do
    [ "$BASE/releases/$old" = "$current_target" ] && continue
    rm -rf "${BASE:?}/releases/$old"
  done

say "Live: $RELEASE_ID"
REMOTE

say "Uploading to $DEPLOY_HOST"
REMOTE_SCRIPT="/tmp/distit-release-$RELEASE_ID.sh"
upload "$TARBALL" "$DEPLOY_HOST:$REMOTE_TAR"
upload "$TMP_DIR/release.sh" "$DEPLOY_HOST:$REMOTE_SCRIPT"

say "Installing and switching on the server"
status=0
remote "bash '$REMOTE_SCRIPT' '$RELEASE_ID' '$REMOTE_TAR' '$REMOTE_BASE' '$KEEP_RELEASES' '$HEALTH_URL' </dev/null; s=\$?; rm -f '$REMOTE_SCRIPT'; exit \$s" || status=$?
[ "$status" -eq 0 ] || die "deploy failed (exit $status); see the messages above"

say "Deployed $RELEASE_ID to $DEPLOY_HOST"
