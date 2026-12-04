#!/usr/bin/env bash
# Deploys the devnet operator to a Linux host with Node 22 and systemd.
#   deploy/deploy.sh <user@host> <ssh-key> [--keys]
# --keys also copies oracle, keeper, funder and bot keypairs from ../../.keys (devnet-only keys;
# never the upgrade-authority wallet). operator.env on the host is created once and then left alone.
set -euo pipefail
HOST=${1:?user@host}
KEY=${2:?ssh key path}
HERE=$(cd "$(dirname "$0")/.." && pwd)
SSH=(ssh -i "$KEY" -o ConnectTimeout=20)
SCP=(scp -i "$KEY" -q)

cd "$HERE"
./node_modules/.bin/esbuild scripts/operator.ts --bundle --platform=node --target=node22 --outfile=dist/operator.cjs --log-level=warning
"${SSH[@]}" "$HOST" 'mkdir -p ~/shroud/keys/bots ~/shroud/data && chmod 700 ~/shroud/keys'
"${SCP[@]}" dist/operator.cjs "$HOST:shroud/operator.cjs"
"${SCP[@]}" deploy/shroud-operator.service "$HOST:shroud/shroud-operator.service"

if [[ "${3:-}" == "--keys" ]]; then
  K="$HERE/../../.keys"
  "${SCP[@]}" "$K/oracle.json" "$K/keeper.json" "$K/funder.json" "$HOST:shroud/keys/"
  "${SCP[@]}" "$K"/bots/*.json "$HOST:shroud/keys/bots/"
  "${SSH[@]}" "$HOST" 'chmod 600 ~/shroud/keys/*.json ~/shroud/keys/bots/*.json'
fi

"${SSH[@]}" "$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
cd ~/shroud
if [[ ! -f operator.env ]]; then
  cat > operator.env <<ENV
ROLES=relayer,keeper,bots,api
RPC_URL=https://api.devnet.solana.com
# Optional: used when RPC_URL rate-limits (429) or is down, e.g. a Helius devnet URL.
RPC_FALLBACK_URL=
PACE=2
BOTS=16
PORT=8787
KEYS_DIR=/home/opc/shroud/keys
DATA_DIR=/home/opc/shroud/data
ADMIN_KEYPAIR=/home/opc/shroud/keys/funder.json
BOT_CHECKS_PER_HOUR=90
ENV
  chmod 600 operator.env
fi
sudo cp shroud-operator.service /etc/systemd/system/shroud-operator.service
sudo systemctl daemon-reload
sudo systemctl enable shroud-operator >/dev/null 2>&1
sudo systemctl restart shroud-operator
sleep 4
systemctl --no-pager --lines=8 status shroud-operator | tail -8
REMOTE
