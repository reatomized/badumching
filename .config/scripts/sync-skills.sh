#!/usr/bin/env bash
# Fetch the agent skills of .config/mise.toml and link them for agents.
#
# kahraman's release tags match its npm versions, so its skill follows the installed package.
#
# --check: fail if that tag is behind, or if the config or its lock has uncommitted changes.
set -euo pipefail
cd "$(dirname "$0")/../.."
CONFIG=.config/mise.toml
LOCK=.config/mise.lock
KEY=skills.kahraman-storybook-testing

fail() {
	echo "✗ $*" >&2
	exit 1
}

version="$(node -p "require('./node_modules/kahraman/package.json').version" 2>/dev/null)" ||
	fail "kahraman is not installed: run 'nub install'"
tag="$(mise config get --file "$CONFIG" "$KEY.ref")"

if [[ "$tag" != "v$version" ]]; then
	[[ "${1:-}" == "--check" ]] &&
		fail "kahraman $version is installed but its skill is pinned to $tag: run .config/scripts/sync-skills.sh and commit"
	mise config set --file "$CONFIG" "$KEY.ref" "v$version"
fi

# Locks a skill whose entry in the config changed, so a stale lock shows up as a diff.
mise install --quiet
mise skills sync --prune --quiet

if [[ "${1:-}" == "--check" ]]; then
	git diff --exit-code --stat HEAD -- "$CONFIG" "$LOCK" >&2 ||
		fail "$CONFIG or $LOCK has uncommitted changes: commit them"
fi
