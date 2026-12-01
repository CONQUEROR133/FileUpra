#!/data/data/com.termux/files/usr/bin/sh
set -eu
cd "$(dirname "$0")/.."
termux-wake-lock
exec pm2 startOrRestart ecosystem.config.cjs --only fileupra --update-env
