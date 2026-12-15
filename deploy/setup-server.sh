#!/usr/bin/env bash
# One-time (and safe to re-run) setup of an Ubuntu 24.04 server for Distit.
#
#   sudo bash setup-server.sh distit.example.com
#
# Run it from the folder that holds the other deploy/ files (scripts/deploy.sh --setup
# uploads them and does this for you). It installs Node.js 24, Caddy, a swapfile,
# automatic security updates, the distit system user and service, and opens ports
# 80/443 in iptables. It never overwrites /etc/distit/distit.env once it exists.
set -euo pipefail

DOMAIN="${1:-}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_USER="${SUDO_USER:-ubuntu}"
APP_DIR=/opt/distit
DATA_DIR=/var/lib/distit
ENV_DIR=/etc/distit
ENV_FILE="$ENV_DIR/distit.env"
NODE_MAJOR=24

say() { printf '\n==> %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run with sudo: sudo bash setup-server.sh <domain>"
[ -n "$DOMAIN" ] || die "usage: sudo bash setup-server.sh <domain>"
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "not a valid domain: $DOMAIN"
for f in distit.env.example distit.service Caddyfile; do
  [ -f "$HERE/$f" ] || die "missing $HERE/$f (run from the deploy/ folder)"
done
id "$DEPLOY_USER" >/dev/null 2>&1 || die "user $DEPLOY_USER does not exist"

export DEBIAN_FRONTEND=noninteractive

# --- Swap -------------------------------------------------------------------------
say "Swap"
if [ -n "$(swapon --show --noheadings)" ]; then
  echo "Swap already on."
else
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "2 GB swapfile on."
fi

# --- Packages ---------------------------------------------------------------------
say "Base packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg debian-keyring debian-archive-keyring \
  apt-transport-https unattended-upgrades

install -d -m 0755 /etc/apt/keyrings

say "Node.js $NODE_MAJOR (NodeSource)"
if [ ! -f /etc/apt/keyrings/nodesource.gpg ]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
fi
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
  > /etc/apt/sources.list.d/nodesource.list

say "Caddy (Cloudsmith)"
if [ ! -f /usr/share/keyrings/caddy-stable-archive-keyring.gpg ]; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
    | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
fi
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  > /etc/apt/sources.list.d/caddy-stable.list

# iptables-persistent asks questions on install unless they are answered first.
echo 'iptables-persistent iptables-persistent/autosave_v4 boolean true' | debconf-set-selections
echo 'iptables-persistent iptables-persistent/autosave_v6 boolean true' | debconf-set-selections

apt-get update -y
apt-get install -y nodejs caddy iptables-persistent netfilter-persistent
echo "node $(node --version), npm $(npm --version), $(caddy version | head -n1)"

say "Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
echo "unattended-upgrades on."

# --- User and folders -------------------------------------------------------------
say "User and folders"
if ! id distit >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin distit
  echo "Created system user distit."
fi
# Code: owned by the deploy user (deploys need no sudo for files), readable by everyone.
install -d -m 0755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR" "$APP_DIR/releases"
# Data: only distit (and root) can read it.
install -d -m 0750 -o distit -g distit "$DATA_DIR"
# Background-removal model cache; every release links <release>/.cache here.
install -d -m 0750 -o distit -g distit "$DATA_DIR/cache"
install -d -m 0750 -o root -g distit "$ENV_DIR"

if [ -f "$ENV_FILE" ]; then
  echo "$ENV_FILE exists, left unchanged."
else
  sed "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMAIN|" "$HERE/distit.env.example" > "$ENV_FILE"
  echo "Created $ENV_FILE."
fi
chown root:distit "$ENV_FILE"
chmod 640 "$ENV_FILE"

# --- systemd service --------------------------------------------------------------
say "systemd service"
install -m 0644 "$HERE/distit.service" /etc/systemd/system/distit.service
systemctl daemon-reload
systemctl enable distit >/dev/null 2>&1
if [ -e "$APP_DIR/current/server.js" ]; then
  systemctl restart distit
  echo "distit restarted."
else
  echo "distit enabled; it starts after the first deploy."
fi

# --- Caddy ------------------------------------------------------------------------
say "Caddy"
sed "s|^__DOMAIN__ {|$DOMAIN {|" "$HERE/Caddyfile" > /etc/caddy/Caddyfile.new
caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null
mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
chmod 644 /etc/caddy/Caddyfile
systemctl enable caddy >/dev/null 2>&1
if systemctl is-active --quiet caddy; then
  systemctl reload caddy
else
  systemctl start caddy
fi
echo "Caddy serves https://$DOMAIN -> 127.0.0.1:5180"

# --- Firewall (iptables on the VM; the cloud firewall is separate) ---------------
say "Firewall: open TCP 80 and 443"
for port in 80 443; do
  if iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
    echo "Port $port already open."
    continue
  fi
  reject_line="$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" { print $1; exit }')"
  if [ -n "$reject_line" ]; then
    iptables -I INPUT "$reject_line" -p tcp -m state --state NEW --dport "$port" -j ACCEPT
  else
    iptables -A INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT
  fi
  echo "Opened port $port."
done
netfilter-persistent save >/dev/null
echo "Rules saved."

# --- Done -------------------------------------------------------------------------
cat <<EOF

Setup finished.

Still to do:
  1. Make sure TCP 80 and 443 are open in the cloud firewall
     (Oracle: VCN -> Security List -> Ingress rules), and that the DNS A record
     for $DOMAIN points at this server.
  2. Optional, for Google sign-in: put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in
       sudo nano $ENV_FILE
     (redirect URI: https://$DOMAIN/auth/google/callback)
  3. Deploy the app from your computer:  scripts/deploy.sh
     After any later change to $ENV_FILE:  sudo systemctl restart distit
EOF
