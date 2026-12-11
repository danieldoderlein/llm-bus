#!/usr/bin/env bash
# Tests install.sh in throwaway repos with a throwaway HOME: it must never touch the real ~/.claude or any
# repo of yours. Every assertion prints PASS or FAIL; one FAIL fails the script.
# The check commands pass their scripts to bash -c in single quotes on purpose: $1, $2 are bash -c arguments.
# shellcheck disable=SC2016
set -euo pipefail
KIT="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL="$KIT/install.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/llm-bus-install-test.XXXXXX")"
MOCK_PID=""
cleanup() { [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
# A kit-shaped Stop hook script the user-level fixtures can point at: the installer counts a hook as the kit's only if the file exists and reads keep-working.on.
mkdir -p "$HOME/kit/keep-working"
cp "$KIT/keep-working/stop-hook.cjs" "$HOME/kit/keep-working/stop-hook.cjs"
FAILS=0
ok() { printf 'PASS %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1" >&2; FAILS=$((FAILS + 1)); }
check() { # check "name" command...
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi
}
newrepo() {
  local d="$TMP/$1"
  mkdir -p "$d"
  git -C "$d" init -q
  git -C "$d" config user.email t@example.invalid
  git -C "$d" config user.name test
  echo "$d"
}
# stop_entries FILE: how many Stop hook commands the settings file holds.
stop_entries() {
  node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const g=(c.hooks&&c.hooks.Stop)||[];console.log(g.reduce((n,x)=>n+(x.hooks||[]).length,0))' "$1"
}
hook_cmds() { # hook_cmds FILE EVENT
  node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const g=(c.hooks&&c.hooks[process.argv[2]])||[];console.log(g.flatMap((x)=>(x.hooks||[]).map((h)=>h.command)).join("\n"))' "$1" "$2"
}

# (a) --no-stop-hook: no Stop entry, but the files and the block are in.
R="$(newrepo a)"
"$INSTALL" --target "$R" --keep-working --no-stop-hook >"$TMP/a.out" 2>&1
check "a: --no-stop-hook says it skipped the hook" grep -q "skipped the Stop hook (--no-stop-hook)" "$TMP/a.out"
if [ -f "$R/.claude/settings.json" ]; then check "a: no Stop entry in the project settings" test "$(stop_entries "$R/.claude/settings.json")" = "0"; else ok "a: no project settings file at all"; fi
check "a: the keep-working files are installed" test -f "$R/.llm-bus/kit/keep-working/stop-hook.cjs"
check "a: the keep-working block is in CLAUDE.md" grep -qF "<!-- BEGIN llm-bus keep-working -->" "$R/CLAUDE.md"
check "a: the marker is git-ignored" grep -qxF ".claude/keep-working.on" "$R/.gitignore"

# (b) a user-level stop-hook.cjs: SKIPPED, and no project Stop entry.
mkdir -p "$HOME/.claude"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/kit/keep-working/stop-hook.cjs || true"}]}]}}
JSON
R="$(newrepo b)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b.out" 2>&1
check "b: a wired user-level hook gives the SKIPPED line" grep -q "SKIPPED the Stop hook: ~/.claude/settings.json already wires this kit.s keep-working/stop-hook.cjs" "$TMP/b.out"
if [ -f "$R/.claude/settings.json" ]; then check "b: no project Stop entry" test "$(stop_entries "$R/.claude/settings.json")" = "0"; else ok "b: no project settings file"; fi
check "b: the real settings file was not edited" grep -qF '$HOME/kit/keep-working/stop-hook.cjs' "$HOME/.claude/settings.json"
# Control: without the user-level wiring the project gets exactly one Stop entry.
rm "$HOME/.claude/settings.json"
R="$(newrepo b2)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b2.out" 2>&1
check "b2 (control): with no user-level hook the project gets one Stop entry" test "$(stop_entries "$R/.claude/settings.json")" = "1"
# Another tool's Stop hook in the user file does not trigger the skip.
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node /other/tool/notify.js"}]}]}}
JSON
R="$(newrepo b3)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b3.out" 2>&1
check "b3: an unrelated user-level Stop hook does not skip ours" test "$(stop_entries "$R/.claude/settings.json")" = "1"
rm "$HOME/.claude/settings.json"

# (b6) A user-level stop-hook.cjs that is NOT the kit's (another tool's hook reads its own marker file, never keep-working.on):
# the project hook is installed as usual and a WARNING names the other one. Review round 5: this case used to be SKIPPED.
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node /somewhere/other/auto/stop-hook.cjs"}]}]}}
JSON
R="$(newrepo b6)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b6.out" 2>&1
check "b6: another tool's stop-hook.cjs does not skip the project hook" test "$(stop_entries "$R/.claude/settings.json")" = "1"
check "b6: the project hook is the kit's" grep -q "keep-working/stop-hook.cjs" "$R/.claude/settings.json"
check "b6: no SKIPPED line" bash -c '! grep -q "SKIPPED the Stop hook" "$1"' _ "$TMP/b6.out"
check "b6: a WARNING names the other hook" grep -q "WARNING: ~/.claude/settings.json wires another stop-hook.cjs.*/somewhere/other/auto/stop-hook.cjs" "$TMP/b6.out"
check "b6: the user-level file was not edited" grep -q "/somewhere/other/auto/stop-hook.cjs" "$HOME/.claude/settings.json"
# The kit's own path with a quoted command and a trailing || true is still the kit's.
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node \"$HOME/kit/keep-working/stop-hook.cjs\" || true"}]}]}}
JSON
R="$(newrepo b6b)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b6b.out" 2>&1
check "b6b: the kit's own quoted user-level hook still skips" bash -c 'grep -q "SKIPPED the Stop hook" "$1" && ! grep -q "WARNING" "$1"' _ "$TMP/b6b.out"
# Review round 7: a quoted kit path with a space is one path, not two tokens: still the kit's own hook.
mkdir -p "$HOME/My Tools/keep-working"
cp "$KIT/keep-working/stop-hook.cjs" "$HOME/My Tools/keep-working/stop-hook.cjs"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node \"$HOME/My Tools/keep-working/stop-hook.cjs\" || true"}]}]}}
JSON
R="$(newrepo b6c)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b6c.out" 2>&1
check "b6c: a quoted kit path with a space still skips (SKIPPED, no WARNING, no project Stop entry)" bash -c 'grep -q "SKIPPED the Stop hook" "$1" && ! grep -q "WARNING" "$1" && ! grep -qs "keep-working/stop-hook.cjs" "$2"' _ "$TMP/b6c.out" "$R/.claude/settings.json"
rm "$HOME/.claude/settings.json"

# (b4) An earlier run wired the project Stop hook; a user-level one is wired now: the project's is removed, other hooks stay.
R="$(newrepo b4)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b4.out" 2>&1
check "b4: with no user-level hook the project has one Stop entry" test "$(stop_entries "$R/.claude/settings.json")" = "1"
node -e 'const f=process.argv[1];const c=JSON.parse(require("fs").readFileSync(f));c.hooks.Stop.push({hooks:[{type:"command",command:"node /other/tool/notify.js"}]});require("fs").writeFileSync(f,JSON.stringify(c,null,2))' "$R/.claude/settings.json"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/kit/keep-working/stop-hook.cjs || true"}]}]}}
JSON
"$INSTALL" --target "$R" --keep-working --dry-run >"$TMP/b4d.out" 2>&1
check "b4: a dry run says it would remove the earlier hook and changes nothing" bash -c 'grep -q "would: removed the Stop hook this kit wired" "$1" && [ "$(grep -c "keep-working/stop-hook.cjs" "$2")" = 1 ]' _ "$TMP/b4d.out" "$R/.claude/settings.json"
"$INSTALL" --target "$R" --keep-working >"$TMP/b4.out" 2>&1
check "b4: the SKIPPED line is printed and the earlier kit hook is removed" grep -q "removed the Stop hook this kit wired" "$TMP/b4.out"
check "b4: the kit's Stop hook is gone and the other tool's stays" bash -c '! grep -q "keep-working/stop-hook.cjs" "$1" && grep -q "/other/tool/notify.js" "$1"' _ "$R/.claude/settings.json"
check "b4: the user-level file was not edited" grep -qF '$HOME/kit/keep-working/stop-hook.cjs' "$HOME/.claude/settings.json"
# --no-stop-hook removes it too.
rm "$HOME/.claude/settings.json"
R="$(newrepo b5)"
"$INSTALL" --target "$R" --keep-working >/dev/null 2>&1
"$INSTALL" --target "$R" --keep-working --no-stop-hook >"$TMP/b5.out" 2>&1
check "b5: --no-stop-hook also removes an earlier kit Stop hook" bash -c '! grep -q "keep-working/stop-hook.cjs" "$1"' _ "$R/.claude/settings.json"
check "b5: and a re-run says nothing to change" bash -c '"$1" --target "$2" --keep-working --no-stop-hook 2>&1 | grep -q "nothing to change"' _ "$INSTALL" "$R"

# (b7) Review round 6, finding 2: the kit's hook is a path that ENDS (/)keep-working/stop-hook.cjs AND exists AND reads keep-working.on.
mkdir -p "$HOME/not-keep-working"
cp "$KIT/keep-working/stop-hook.cjs" "$HOME/not-keep-working/stop-hook.cjs"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/not-keep-working/stop-hook.cjs || true"}]}]}}
JSON
R="$(newrepo b7)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b7.out" 2>&1
check "b7: a path that only ends the same letters is not the kit's: project hook installed" test "$(stop_entries "$R/.claude/settings.json")" = "1"
check "b7: ...no SKIPPED line, and a WARNING names that hook" bash -c '! grep -q "SKIPPED the Stop hook" "$1" && grep -q "WARNING: ~/.claude/settings.json wires another stop-hook.cjs.*not-keep-working/stop-hook.cjs" "$1"' _ "$TMP/b7.out"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/gone/keep-working/stop-hook.cjs || true"}]}]}}
JSON
R="$(newrepo b7b)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b7b.out" 2>&1
check "b7b: a kit-looking path that does not exist is not the kit's: project hook installed, WARNING" bash -c '! grep -q "SKIPPED the Stop hook" "$1" && grep -q "WARNING: ~/.claude/settings.json wires another" "$1" && [ "$(grep -c "keep-working/stop-hook.cjs" "$2")" = 1 ]' _ "$TMP/b7b.out" "$R/.claude/settings.json"
mkdir -p "$HOME/empty/keep-working"
echo "// a different hook" >"$HOME/empty/keep-working/stop-hook.cjs"
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/empty/keep-working/stop-hook.cjs || true"}]}]}}
JSON
R="$(newrepo b7c)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b7c.out" 2>&1
check "b7c: a keep-working/stop-hook.cjs that never reads keep-working.on is not the kit's" bash -c '! grep -q "SKIPPED the Stop hook" "$1" && grep -q "WARNING" "$1"' _ "$TMP/b7c.out"

# (b8) Finding 3: two user-level Stop hooks, the kit's and another tool's: SKIPPED and the WARNING both print.
cat >"$HOME/.claude/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/kit/keep-working/stop-hook.cjs || true"},{"type":"command","command":"node /somewhere/other/auto/stop-hook.cjs"}]}]}}
JSON
R="$(newrepo b8)"
"$INSTALL" --target "$R" --keep-working >"$TMP/b8.out" 2>&1
check "b8: SKIPPED is printed" grep -q "SKIPPED the Stop hook" "$TMP/b8.out"
check "b8: and the WARNING names the other hook too" grep -q "WARNING: ~/.claude/settings.json wires another stop-hook.cjs.*/somewhere/other/auto/stop-hook.cjs" "$TMP/b8.out"
rm "$HOME/.claude/settings.json"

# (b9) Finding 4: the same settings sources as the preflight: CLAUDE_CONFIG_DIR, the project's settings.local.json.
mkdir -p "$TMP/cfgdir"
cat >"$TMP/cfgdir/settings.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/kit/keep-working/stop-hook.cjs || true"}]}]}}
JSON
R="$(newrepo b9)"
CLAUDE_CONFIG_DIR="$TMP/cfgdir" "$INSTALL" --target "$R" --keep-working >"$TMP/b9.out" 2>&1
check "b9: a kit hook in CLAUDE_CONFIG_DIR/settings.json is found: SKIPPED, no project entry" bash -c 'grep -q "SKIPPED the Stop hook: .*cfgdir/settings.json" "$1"' _ "$TMP/b9.out"
if [ -f "$R/.claude/settings.json" ]; then check "b9: no project Stop entry" test "$(stop_entries "$R/.claude/settings.json")" = "0"; else ok "b9: no project settings file"; fi
R="$(newrepo b9b)"
mkdir -p "$R/.claude"
cat >"$R/.claude/settings.local.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node $HOME/kit/keep-working/stop-hook.cjs || true"}]}]}}
JSON
"$INSTALL" --target "$R" --keep-working >"$TMP/b9b.out" 2>&1
check "b9b: a kit hook in the project's settings.local.json is found: SKIPPED, one wiring" bash -c 'grep -q "SKIPPED the Stop hook: .claude/settings.local.json" "$1" && { [ ! -f "$2/.claude/settings.json" ] || ! grep -q "keep-working/stop-hook.cjs" "$2/.claude/settings.json"; }' _ "$TMP/b9b.out" "$R"
R="$(newrepo b9c)"
mkdir -p "$R/.claude"
cat >"$R/.claude/settings.local.json" <<'JSON'
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node /somewhere/other/auto/stop-hook.cjs"}]}]}}
JSON
"$INSTALL" --target "$R" --keep-working >"$TMP/b9c.out" 2>&1
check "b9c: another tool's hook in settings.local.json gets the WARNING" grep -q "WARNING: .claude/settings.local.json wires another stop-hook.cjs.*/somewhere/other/auto/stop-hook.cjs" "$TMP/b9c.out"
check "b9d (control): a re-run does not call the project's own installed hook another tool's" bash -c '"$1" --target "$2" --keep-working 2>&1 | { ! grep -q "settings.json wires another"; }' _ "$INSTALL" "$R"

# (c) --admin-local: standard block in CLAUDE.md, lead block in CLAUDE.local.md, which is git-ignored.
R="$(newrepo c)"
"$INSTALL" --target "$R" --admin-local >"$TMP/c.out" 2>&1
check "c: CLAUDE.md holds the standard block" grep -qF "<!-- BEGIN llm-bus block -->" "$R/CLAUDE.md"
check "c: CLAUDE.md does not hold the lead block" test "$(grep -c "llm-bus lead block" "$R/CLAUDE.md")" = "0"
check "c: CLAUDE.md is not the admin block" bash -c '! cmp -s <(sed -n "/BEGIN llm-bus block/,/END llm-bus block/p" "$1") "$2"' _ "$R/CLAUDE.md" "$KIT/instructions/CLAUDE.md.admin-block.md"
check "c: CLAUDE.local.md holds the lead block" grep -qF "<!-- BEGIN llm-bus lead block -->" "$R/CLAUDE.local.md"
check "c: the lead block is the admin text" grep -qF "$(sed -n '3p' "$KIT/instructions/CLAUDE.md.admin-block.md")" "$R/CLAUDE.local.md"
check "c: .gitignore lists CLAUDE.local.md" grep -qxF "CLAUDE.local.md" "$R/.gitignore"
check "c: git does not see CLAUDE.local.md" bash -c '! git -C "$1" status --porcelain -uall | grep -q "CLAUDE.local.md"' _ "$R"
cp "$R/CLAUDE.local.md" "$TMP/local.before"
# The round 3 regression: a second run WITHOUT the flag leaves CLAUDE.local.md byte-identical.
"$INSTALL" --target "$R" >"$TMP/c2.out" 2>&1
check "c: a re-run without --admin-local leaves CLAUDE.local.md byte-identical" cmp -s "$TMP/local.before" "$R/CLAUDE.local.md"
"$INSTALL" --target "$R" --admin-local >"$TMP/c3.out" 2>&1
check "c: a re-run with --admin-local leaves it byte-identical too" cmp -s "$TMP/local.before" "$R/CLAUDE.local.md"
# --admin puts the lead block in CLAUDE.md; a later plain run warns that it replaces it.
R2="$(newrepo c4)"
"$INSTALL" --target "$R2" --admin >/dev/null 2>&1
"$INSTALL" --target "$R2" >"$TMP/c4.out" 2>&1
check "c: replacing a lead block in CLAUDE.md warns" grep -q "WARNING: CLAUDE.md holds the lead block" "$TMP/c4.out"
check "c: and the warning names --admin-local" grep -q "re-run with --admin-local" "$TMP/c4.out"
set +e
"$INSTALL" --target "$R2" --admin --admin-local >/dev/null 2>&1
RC=$?
set -e
check "c: --admin with --admin-local exits 2" test "$RC" = "2"

# (d) --waiter: gitignore lines, hooks, files; a mock waiter run leaves no state file for git to see.
R="$(newrepo d)"
"$INSTALL" --target "$R" --waiter >"$TMP/d.out" 2>&1
for f in waiter.cjs session-lock.cjs llm-bus-waiter.service com.llm-bus.waiter.plist README.md; do
  check "d: .llm-bus/kit/waiter/$f is installed" test -f "$R/.llm-bus/kit/waiter/$f"
done
for line in ".llm-bus-waiter.cursor*" ".llm-bus/waiter.cursor*" ".llm-bus/session.lock"; do
  check "d: .gitignore has $line" grep -qxF "$line" "$R/.gitignore"
done
hook_cmds "$R/.claude/settings.json" SessionStart >"$TMP/d.start"
hook_cmds "$R/.claude/settings.json" SessionEnd >"$TMP/d.end"
check "d: SessionStart is wired to session-lock.cjs start" grep -q 'session-lock.cjs" start' "$TMP/d.start"
check "d: SessionEnd is wired to session-lock.cjs end" grep -q 'session-lock.cjs" end' "$TMP/d.end"
git -C "$R" add -A >/dev/null 2>&1 && git -C "$R" commit -qm "kit" >/dev/null 2>&1 || true
node -e '
  const http = require("http");
  const s = http.createServer((q, r) => { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify({ work: true, cursor: 7, actor: "me/bot", changed: [{ project: "p", task_id: 1, actor: "pat" }], posts: [], truncated: false })); });
  s.listen(0, "127.0.0.1", () => { require("fs").writeFileSync(process.argv[1], String(s.address().port)); });
' "$TMP/mock.port" &
MOCK_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$TMP/mock.port" ] && break; sleep 0.3; done
PORT="$(cat "$TMP/mock.port")"
(cd "$R" && LLM_BUS_TOKEN=x node .llm-bus/kit/waiter/waiter.cjs --url "http://127.0.0.1:$PORT" --once --timeout 1 --batch --lock .llm-bus/session.lock --max-runs 3 --state .llm-bus/waiter.cursor --exec true >/dev/null 2>&1)
(cd "$R" && LLM_BUS_TOKEN=x node .llm-bus/kit/waiter/waiter.cjs --url "http://127.0.0.1:$PORT" --once --timeout 1 --exec true >/dev/null 2>&1)
check "d: the waiter wrote its state (cursor and runs files exist)" test -f "$R/.llm-bus/waiter.cursor" -a -f "$R/.llm-bus/waiter.cursor.runs" -a -f "$R/.llm-bus-waiter.cursor"
check "d: git status lists no cursor, runs, lock or tmp file" bash -c '! git -C "$1" status --porcelain -uall | grep -Eq "cursor|runs|lock|tmp"' _ "$R"
# The control: without the gitignore lines those files WOULD show (a check that cannot fail is not a check).
R3="$(newrepo d2)"
(cd "$R3" && mkdir -p .llm-bus && LLM_BUS_TOKEN=x node "$KIT/waiter/waiter.cjs" --url "http://127.0.0.1:$PORT" --once --timeout 1 --state .llm-bus/waiter.cursor --exec true >/dev/null 2>&1)
check "d2 (control): in a repo without the lines the cursor shows in git status" bash -c 'git -C "$1" status --porcelain -uall | grep -q "cursor"' _ "$R3"

# (e) a re-run changes nothing.
R="$(newrepo e)"
"$INSTALL" --target "$R" --agents-md --claude-hooks --waiter --keep-working --admin-local >/dev/null 2>&1
"$INSTALL" --target "$R" --agents-md --claude-hooks --waiter --keep-working --admin-local >"$TMP/e.out" 2>&1
check "e: a re-run prints nothing to change" grep -q "nothing to change" "$TMP/e.out"

if [ "$FAILS" -gt 0 ]; then
  printf '%s assertion(s) failed\n' "$FAILS" >&2
  exit 1
fi
echo "install tests: all passed"
