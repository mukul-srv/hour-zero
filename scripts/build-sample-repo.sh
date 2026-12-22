#!/usr/bin/env bash
# Builds a local git repo of the sample app "Halcyon Status" from fixtures/sample-app/.
# Tags v0.9.0, v1.0.0, v1.1.0; branches release/1.0 and release/1.1 (supported lines); main = v1.1.0.
# Static only: this script never installs anything. Pushing the result to GitHub is a manual step.
# Usage: scripts/build-sample-repo.sh <target-dir>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:?usage: build-sample-repo.sh <target-dir>}"
if [ -e "$TARGET" ] && [ -n "$(ls -A "$TARGET" 2>/dev/null)" ]; then
  echo "refusing: $TARGET exists and is not empty" >&2
  exit 1
fi
mkdir -p "$TARGET"
cd "$TARGET"
git init -q -b main
git config core.autocrlf false
git config user.name "hour-zero-fixtures"
git config user.email "fixtures@hour-zero.invalid"
export GIT_AUTHOR_DATE="2026-12-01T00:00:00Z" GIT_COMMITTER_DATE="2026-12-01T00:00:00Z"

cat > README.md <<'MD'
# Halcyon Status (sample app)

The product that the Hour Zero crew protects. Three tagged releases with static lockfiles.

DANGER: tag v0.9.0 pins eslint-config-prettier@8.10.1, a compromised version removed from npm.
Never run `npm ci` or `npm install` at that tag. Everywhere else install with `--ignore-scripts`.
MD
printf 'node_modules/\n' > .gitignore
printf 'ignore-scripts=true\n' > .npmrc

for tag in v0.9.0 v1.0.0 v1.1.0; do
  cp "$ROOT/fixtures/sample-app/$tag/package.json" "$ROOT/fixtures/sample-app/$tag/package-lock.json" "$ROOT/fixtures/sample-app/$tag/test.mjs" .
  git add -A
  git commit -q -m "Release $tag"
  git tag "$tag"
  case "$tag" in
    v1.0.0) git branch release/1.0 ;;
    v1.1.0) git branch release/1.1 ;;
  esac
done
git log --oneline --decorate --all
