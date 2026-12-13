#!/bin/bash
# ==============================================================================
# MachineCare GPS Server (Traccar 6.5) & Telematics Bridge VPS Setup Script
# Target OS: Ubuntu 22.04 / 24.04 LTS (Docker Compose recommended stack)
# Target Domain: gps.machinecare.co.tz
# ==============================================================================

set -euo pipefail

DOMAIN="${DOMAIN:-gps.machinecare.co.tz}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@machinecare.co.tz}"
APP_DIR="/opt/machinecare-gps-service"

echo "=========================================================="
echo " Starting MachineCare GPS Server Provisioning on $(hostname)"
echo " Domain:  $DOMAIN"
echo " App Dir: $APP_DIR"
echo "=========================================================="

# 1. Update OS & Install Core Dependencies + Docker + Node.js 20
echo "[1/6] Installing dependencies (Docker, Nginx, Certbot, UFW, Fail2Ban, Node.js 20)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update && apt-get upgrade -y
apt-get install -y curl wget git unzip ufw fail2ban nginx certbot python3-certbot-nginx \
  ca-certificates gnupg lsb-release htop jq

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable docker
  systemctl start docker
fi

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

# Create non-root service user if missing
if ! id -u machinecare >/dev/null 2>&1; then
  useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin machinecare
fi
mkdir -p "$APP_DIR"
chown -R machinecare:machinecare "$APP_DIR"

# 2. Configure UFW Firewall (ALL 12 Supported Cellular & Satellite Protocols)
echo "[2/6] Configuring UFW Firewall for all Teltonika & Multi-Brand Telematics Ports..."
ufw default deny incoming
ufw default allow outgoing

# Management & Web Ports
ufw allow 22/tcp comment 'SSH Remote Access'
ufw allow 80/tcp comment 'HTTP Let’s Encrypt Challenge'
ufw allow 443/tcp comment 'HTTPS Secure Reverse Proxy'

# Hardware Tracker Listener Ports (TCP & UDP)
ufw allow 5027/tcp comment 'Teltonika FMB/FMC TCP'
ufw allow 5027/udp comment 'Teltonika FMB/FMC UDP'
ufw allow 5023/tcp comment 'GT06 / Concox / Jimi IoT TCP'
ufw allow 5023/udp comment 'GT06 / Concox / Jimi IoT UDP'
ufw allow 5013/tcp comment 'SinoTrack / H02 TCP'
ufw allow 5013/udp comment 'SinoTrack / H02 UDP'
ufw allow 5046/tcp comment 'Ruptela Pro5/Trace5 TCP'
ufw allow 5020/tcp comment 'Meitrack TCP'
ufw allow 5020/udp comment 'Meitrack UDP'
ufw allow 5004/tcp comment 'Queclink GL200 TCP'
ufw allow 5004/udp comment 'Queclink GL200 UDP'
ufw allow 5011/tcp comment 'Suntech TCP'
ufw allow 5011/udp comment 'Suntech UDP'
ufw allow 5001/tcp comment 'Coban GPS103 TCP'
ufw allow 5001/udp comment 'Coban GPS103 UDP'
ufw allow 5002/tcp comment 'Coban TK103 TCP'
ufw allow 5002/udp comment 'Coban TK103 UDP'
ufw allow 5039/tcp comment 'Wialon IPS TCP'
ufw allow 6248/tcp comment 'Iridium SBD T622 TCP'
ufw allow 5055/tcp comment 'OsmAnd / Satellite HTTP'

echo "y" | ufw enable
ufw status verbose

# 3. Configure Fail2Ban for Brute-Force Protection
echo "[3/6] Hardening server with Fail2Ban..."
cat << 'F2B' > /etc/fail2ban/jail.local
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 5

[sshd]
enabled = true
port = ssh
filter = sshd
logpath = /var/log/auth.log
maxretry = 3
F2B
systemctl restart fail2ban
systemctl enable fail2ban

# 4. Build & Launch Traccar 6.5 + PostgreSQL + MachineCare GPS Bridge via Docker Compose
echo "[4/6] Starting Docker stack (traccar-db, traccar 6.5, gps-bridge)..."
if [ -f "$APP_DIR/docker-compose.yml" ]; then
  cd "$APP_DIR"
  if [ ! -f ".env" ] && [ -f ".env.example" ]; then
    cp .env.example .env
    echo "IMPORTANT: Edit $APP_DIR/.env with your live credentials, then run: docker compose up -d --build"
  else
    docker compose up -d --build
  fi
else
  echo "INFO: Copy services/gps-tracking-service/* into $APP_DIR, configure .env, and run: docker compose up -d --build"
fi

# 5. Configure Nginx Reverse Proxy & WebSocket Headers
echo "[5/6] Setting up Nginx Reverse Proxy for $DOMAIN..."
cat << NGINX_CONF > "/etc/nginx/sites-available/$DOMAIN"
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 80;
    server_name $DOMAIN;

    location / {
        proxy_pass http://127.0.0.1:8082;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # WebSocket timeouts
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
NGINX_CONF

ln -sf "/etc/nginx/sites-available/$DOMAIN" /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# 6. Obtain Let's Encrypt SSL/TLS Certificate
echo "[6/6] SSL/TLS Certificate..."
if [ "${1:-}" == "--cert" ]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$ADMIN_EMAIL" --redirect
  echo "SSL configured successfully!"
else
  echo "Run 'sudo certbot --nginx -d $DOMAIN' once DNS A-record points to this server IP."
fi

echo "=========================================================="
echo " MachineCare GPS Server Provisioning Complete!"
echo " Web UI / API:    https://$DOMAIN"
echo " Teltonika Port:  5027 (TCP & UDP)"
echo " GT06/Concox:     5023 (TCP & UDP)"
echo " SinoTrack H02:   5013 (TCP & UDP)"
echo " Coban GPS/TK103: 5001 / 5002 (TCP & UDP)"
echo " Wialon IPS:      5039 (TCP)"
echo "=========================================================="
