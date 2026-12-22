#!/usr/bin/env bash
# Builds the server and the web app and installs them on a Linux host with systemd and Node 24+:
#   deploy.sh <ssh-host>
# The host keeps its settings in /etc/badumching.env (README, "Deploy") and its data in
# /var/lib/badumching; both must outlive a deploy, so this only replaces /opt/badumching.
set -euo pipefail

host="${1:?usage: deploy.sh <ssh-host>}"
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain)" ] || {
	echo "Commit first: a deploy is of a commit" >&2
	exit 1
}
commit="$(git rev-parse --short HEAD)"
mise run --force build:webapp
mise run --force build:server

echo "Installing $commit on $host"
tar -C .var/dist -cz server webapp | ssh -o BatchMode=yes "$host" 'set -eu
	test -r /etc/badumching.env || sudo test -r /etc/badumching.env
	sudo rm -rf /opt/badumching.new
	sudo mkdir -p /opt/badumching.new
	sudo tar -C /opt/badumching.new -xz --no-same-owner'
ssh -o BatchMode=yes "$host" 'sudo tee /etc/systemd/system/badumching.service >/dev/null' <.config/badumching.service
ssh -o BatchMode=yes "$host" 'set -eu
	sudo rm -rf /opt/badumching.old
	if [ -d /opt/badumching ]; then sudo mv /opt/badumching /opt/badumching.old; fi
	sudo mv /opt/badumching.new /opt/badumching
	sudo systemctl daemon-reload
	sudo systemctl enable --quiet badumching
	sudo systemctl restart badumching
	port="$(sudo sed -n "s/^PORT=//p" /etc/badumching.env)"
	curl -fsS --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null "http://127.0.0.1:${port:-3000}/"'
echo "$commit is running on $host"
