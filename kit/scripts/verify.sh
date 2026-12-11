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
# The plist hands the waiter and every argument to the shell as SEPARATE arguments: a $VAR, a backtick or a quote in
# the rendered EXEC must arrive literally (it once expanded at service start and put the token on argv). Run the
# plist's own wrapper with printf standing in for node and read the last argument back.
if command -v python3 >/dev/null 2>&1; then
  LLM_BUS_TOKEN=SECRET-TOKEN-VALUE python3 - waiter/com.llm-bus.waiter.plist <<'PY'
import os, plistlib, subprocess, sys
exec_text = "claude -p `x` $LLM_BUS_TOKEN 'y' \"q\""
raw = open(sys.argv[1], encoding="utf-8").read()
for k, v in {"@REPO@": "/srv/proj", "@AGENT@": "owner/lead", "@PATH@": "/usr/bin:/bin", "@HOME@": "/home/me"}.items():
    raw = raw.replace(k, v)
raw = raw.replace("<string>@EXEC@</string>", "<string>" + exec_text.replace("&", "&amp;").replace("<", "&lt;") + "</string>")
args = plistlib.loads(raw.encode())["ProgramArguments"]
i = args.index("llm-bus-waiter")
script, name, rest = args[2], args[i], args[i + 1:]
# Replace "/usr/bin/env node waiter.cjs" by printf: the remaining arguments are the waiter's own.
out = subprocess.run(["/bin/sh", "-c", script, name, "/usr/bin/printf", "[%s]\\n", *rest[3:]], capture_output=True, text=True, env=dict(os.environ))
last = [l for l in out.stdout.splitlines() if l.startswith("[")][-1]
assert last == "[" + exec_text + "]", "EXEC did not arrive literally: " + last
assert "SECRET-TOKEN-VALUE" not in out.stdout, "the token reached the argv"
assert "--token-file" in rest and "/home/me/.config/llm-bus/waiter.env" in rest, "the plist must read the token from a file"
print("plist: a rendered EXEC with $, backticks and quotes arrives literally; no token on argv")
PY
else
  echo "SKIPPED: python3 is not installed, so the plist's literal-argument check did not run" >&2
fi
# The README's render guard must refuse what a unit or shell would expand.
# shellcheck disable=SC2016
for bad in 'claude -p $X' 'claude -p `x`' 'claude -p 50%' 'a | b' 'a & b' 'a < b' 'a "b"' 'a \ b'; do
  printf '%s' "$bad" | grep -q '[$`\\%|&<"]' || { echo "the render guard accepts: $bad" >&2; exit 1; }
done
if printf '%s' "claude -p 'Work the board.' --allowedTools 'mcp__llm-bus-lead__*'" | grep -q '[$`\\%|&<"]'; then
  echo "the render guard refuses the README's own example" >&2
  exit 1
fi
echo "render guard: refuses a dollar sign, backtick, backslash, percent, pipe, ampersand, < and a double quote; accepts the README example"
rm -rf "$TPL"

echo "== scrub (names, paths, ids, em dashes, emoji)"
bash scripts/check-scrub.sh --self-test
bash scripts/check-scrub.sh

echo "== all checks passed"
