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

echo "== service templates"
# Render the placeholders with harmless values, then lint what each platform's tool can lint here.
TPL="$(mktemp -d "${TMPDIR:-/tmp}/llm-bus-tpl.XXXXXX")"
sed -e 's|@REPO@|/srv/proj|g' -e 's|@AGENT@|owner/lead|g' -e "s|@EXEC@|claude -p 'work the board'|g" -e 's|@PATH@|/usr/local/bin:/usr/bin:/bin|g' waiter/llm-bus-waiter.service >"$TPL/llm-bus-waiter.service"
sed -e 's|@REPO@|/srv/proj|g' -e 's|@AGENT@|owner/lead|g' -e "s|@EXEC@|claude -p 'work the board'|g" -e 's|@PATH@|/usr/local/bin:/usr/bin:/bin|g' -e 's|@HOME@|/home/me|g' waiter/com.llm-bus.waiter.plist >"$TPL/com.llm-bus.waiter.plist"
if grep -q '@[A-Z]*@' "$TPL/llm-bus-waiter.service" "$TPL/com.llm-bus.waiter.plist"; then echo "unrendered placeholder in a template" >&2; exit 1; fi
if command -v plutil >/dev/null 2>&1; then
  plutil -lint "$TPL/com.llm-bus.waiter.plist"
elif command -v xmllint >/dev/null 2>&1; then
  xmllint --noout "$TPL/com.llm-bus.waiter.plist" && echo "plist: well-formed XML (xmllint)"
else
  echo "SKIPPED: neither plutil nor xmllint is installed, so the launchd plist was not linted" >&2
fi
if command -v systemd-analyze >/dev/null 2>&1; then
  XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp}" systemd-analyze --user verify "$TPL/llm-bus-waiter.service"
elif [ "${KIT_VERIFY_DOCKER:-0}" = "1" ] && command -v docker >/dev/null 2>&1; then
  # A throwaway Debian container with systemd-analyze (needs network for apt). Opt in with KIT_VERIFY_DOCKER=1.
  docker run --rm -i debian:bookworm bash -c 'cat >/tmp/llm-bus-waiter.service; apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq systemd >/dev/null 2>&1; mkdir -p /srv/proj/.llm-bus/kit/waiter /root/.config/llm-bus /tmp/xdg; touch /srv/proj/.llm-bus/kit/waiter/waiter.cjs /root/.config/llm-bus/waiter.env; XDG_RUNTIME_DIR=/tmp/xdg systemd-analyze --user verify /tmp/llm-bus-waiter.service' <"$TPL/llm-bus-waiter.service"
else
  echo "SKIPPED: no systemd-analyze here (and KIT_VERIFY_DOCKER=1 not set), so the systemd unit was NOT checked" >&2
fi
rm -rf "$TPL"

echo "== scrub (names, paths, ids, em dashes, emoji)"
bash scripts/check-scrub.sh --self-test
bash scripts/check-scrub.sh

echo "== all checks passed"
