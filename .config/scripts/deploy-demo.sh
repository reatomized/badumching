#!/usr/bin/env bash
# Deploys the Convex functions and the built web app to the demo deployment named by
# CONVEX_DEPLOY_KEY in .env.demo.local. The Convex CLI prefers the deployment in .env.local (and
# CONVEX_AGENT_MODE from mise), so the push and the upload run from a worktree of HEAD that has
# neither: commit what should go out first.
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root"
[ -f .env.demo.local ] || {
	echo "Put CONVEX_DEPLOY_KEY for the demo deployment in .env.demo.local" >&2
	exit 1
}
# Read as plain KEY=value lines: a deploy key holds a `|`, which sourcing would run as a pipe.
while IFS='=' read -r key value; do
	case "$key" in '' | '#'*) continue ;; esac
	export "$key=$value"
done <.env.demo.local
unset CONVEX_AGENT_MODE CONVEX_DEPLOYMENT

tree="$(mktemp -d)/demo"
git worktree add --detach --quiet "$tree" HEAD
trap 'git -C "$root" worktree remove --force "$tree"' EXIT
ln -s "$root/node_modules" "$tree/node_modules"

cd "$tree"
url="${DEMO_CONVEX_URL:-}"
site="${DEMO_CONVEX_SITE_URL:-}"
[ -n "$url" ] && [ -n "$site" ] || {
	echo "Set DEMO_CONVEX_URL (.convex.cloud) and DEMO_CONVEX_SITE_URL (.convex.site) in .env.demo.local" >&2
	exit 1
}
nub exec convex deploy --yes --typecheck disable

out="$root/.var/dist/demo"
(cd "$root" && VITE_CONVEX_URL="$url" VITE_CONVEX_SITE_URL="$site" VITE_CONNECT_LOGGER=false \
	WEBAPP_OUT_DIR="$out" WEBAPP_BASE_URL=/ nub exec vp build)
nub exec static-hosting upload --dist "$out" --prod
echo "The demo is live at $site"
