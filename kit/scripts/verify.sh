#!/usr/bin/env bash
# Runs every check the kit has: syntax, shellcheck, and all test suites.
set -euo pipefail
ROOT="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "== node --check"
while IFS= read -r f; do
  node --check "$f"
done < <(find . -type f \( -name '*.cjs' -o -name '*.mjs' \) ! -path './.git/*' | sort)

echo "== shellcheck"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck install.sh hooks/pre-commit scripts/*.sh
else
  echo "shellcheck not installed: skipped" >&2
fi

echo "== tests"
node keep-working/test.cjs
env -u CLAUDE_CODE_SESSION_ID -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT node keep-working/test.cjs
node waiter/test.cjs
node hooks/test.mjs
bash scripts/test-install.sh

echo "== scrub (names, paths, ids, em dashes, emoji)"
bash scripts/check-scrub.sh --self-test
bash scripts/check-scrub.sh

echo "== all checks passed"
