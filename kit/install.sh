#!/usr/bin/env bash
# LLM Bus agent kit installer. Idempotent: safe to re-run, and a re-run updates what the kit owns.
#
# Run it from inside the repo you want to set up (or pass --target DIR):
#
#   /path/to/llm-bus/kit/install.sh [options]
#
# What it does by default:
#   1. Adds (or updates) the "work the bus" instruction block in CLAUDE.md, between
#      <!-- BEGIN llm-bus block --> and <!-- END llm-bus block --> markers. Text outside the markers
#      is never touched.
#   2. Installs the git pre-commit hook (fail-open numbering check) and copies its reconcile script
#      to .llm-bus/kit/hooks/.
#   3. Seeds llm-bus.config.json if there is none, and keeps hook logs out of git.
#
# Options:
#   --agents-md      also add the block to AGENTS.md (Codex, Cursor and other agents)
#   --no-claude-md   do not touch CLAUDE.md
#   --admin          use the admin/lead block instead of the standard one, in CLAUDE.md
#   --admin-local    Claude Code only: the standard block goes in CLAUDE.md (committed, for everyone) and the
#                    lead block in CLAUDE.local.md (gitignored, loaded for this checkout's lead only). Not with --admin.
#   --no-git-hook    skip the git pre-commit hook
#   --claude-hooks   wire the Claude Code PostToolUse reconcile hook in .claude/settings.json
#   --waiter         copy the waiter, its session-lock hook (wired as SessionStart and SessionEnd), the systemd
#                    and launchd templates and their README to .llm-bus/kit/waiter/, and keep its cursor, runs and
#                    lock files out of git
#   --keep-working   install keep-working mode: files, Stop hook in .claude/settings.json, the
#                    instruction block, and a .gitignore entry for its marker file
#   --no-stop-hook   with --keep-working: install everything except the project Stop hook. The installer also
#                    skips it by itself when ~/.claude/settings.json already wires this kit's own
#                    keep-working/stop-hook.cjs (one wiring, never both: two Stop hooks wake a session twice).
#                    Any other stop-hook.cjs there does not skip it: the project hook is installed and a
#                    WARNING names the other one. Either way it REMOVES a project Stop
#                    hook of this kit that an earlier run wired
#   --target DIR     the repo to set up (default: the repo containing the current directory)
#   --dry-run        print every change that would be made, and make none
#   -h, --help       this text
#
# This script never asks for, reads or stores a token. The agent connects to the bus by OAuth
# sign-in: https://llm-bus.com/start
set -euo pipefail

DRY=0
DO_CLAUDE_MD=1
DO_AGENTS_MD=0
DO_ADMIN=0
DO_ADMIN_LOCAL=0
DO_STOP_HOOK=1
DO_GIT_HOOK=1
DO_CLAUDE_HOOKS=0
DO_WAITER=0
DO_KEEP=0
TARGET=""

usage() {
  sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --agents-md) DO_AGENTS_MD=1 ;;
    --no-claude-md) DO_CLAUDE_MD=0 ;;
    --admin) DO_ADMIN=1 ;;
    --admin-local) DO_ADMIN_LOCAL=1 ;;
    --no-stop-hook) DO_STOP_HOOK=0 ;;
    --no-git-hook) DO_GIT_HOOK=0 ;;
    --claude-hooks) DO_CLAUDE_HOOKS=1 ;;
    --waiter) DO_WAITER=1 ;;
    --keep-working) DO_KEEP=1 ;;
    --dry-run) DRY=1 ;;
    --target)
      shift
      [ $# -gt 0 ] || { echo "[llm-bus] --target needs a directory" >&2; exit 2; }
      TARGET="$1"
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[llm-bus] unknown argument: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

if [ "$DO_ADMIN" = "1" ] && [ "$DO_ADMIN_LOCAL" = "1" ]; then
  echo "[llm-bus] --admin and --admin-local are exclusive: --admin puts the lead block in CLAUDE.md, --admin-local in CLAUDE.local.md" >&2
  exit 2
fi

KIT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd)"

if [ -n "$TARGET" ]; then
  [ -d "$TARGET" ] || { echo "[llm-bus] --target is not a directory: $TARGET" >&2; exit 1; }
  START="$(cd -P "$TARGET" && pwd)"
else
  START="$(pwd)"
fi
if ! ROOT="$(git -C "$START" rev-parse --show-toplevel 2>/dev/null)"; then
  echo "[llm-bus] $START is not inside a git repository; run this from inside the repo to set up." >&2
  exit 1
fi

say() { printf '[llm-bus] %s\n' "$*"; }
act() { # act "<what>" - the verb depends on the mode
  if [ "$DRY" = "1" ]; then say "would: $*"; else say "$*"; fi
}
[ "$DRY" = "1" ] && say "dry run: nothing will be written"
say "repo: $ROOT"

CHANGED=0

# copy_file SRC DEST [exec]: copy when missing or different; report either way.
copy_file() {
  local src="$1" dest="$2" mode="${3:-}"
  if [ -f "$dest" ] && cmp -s "$src" "$dest"; then
    say "unchanged: ${dest#"$ROOT"/}"
    return 0
  fi
  local verb="installed"
  [ -f "$dest" ] && verb="updated"
  act "$verb ${dest#"$ROOT"/}"
  CHANGED=1
  if [ "$DRY" = "0" ]; then
    mkdir -p "$(dirname "$dest")"
    cp "$src" "$dest"
    [ "$mode" = "exec" ] && chmod +x "$dest"
  fi
  return 0
}

# upsert_block FILE BLOCKFILE BEGIN END: insert the block, or replace the text between the markers.
upsert_block() {
  local file="$1" block="$2" begin="$3" end="$4" rel
  rel="${file#"$ROOT"/}"
  if [ ! -f "$file" ]; then
    act "created $rel with the block"
    CHANGED=1
    if [ "$DRY" = "0" ]; then cp "$block" "$file"; fi
    return 0
  fi
  if grep -qF "$begin" "$file"; then
    if ! grep -qF "$end" "$file"; then
      say "SKIPPED $rel: it has the BEGIN marker but no END marker; fix it by hand, then re-run"
      return 0
    fi
    local current
    current="$(awk -v b="$begin" -v e="$end" '
      index($0, b) { on = 1 }
      on { print }
      index($0, e) { on = 0 }
    ' "$file")"
    if [ "$current" = "$(cat "$block")" ]; then
      say "unchanged: $rel (block is current)"
      return 0
    fi
    act "updated the block in $rel"
    CHANGED=1
    if [ "$DRY" = "0" ]; then
      local tmp
      tmp="$(mktemp "${file}.XXXXXX")"
      awk -v b="$begin" -v e="$end" -v blockfile="$block" '
        index($0, b) && !done {
          while ((getline line < blockfile) > 0) print line
          close(blockfile)
          skipping = 1
        }
        !skipping { print }
        skipping && index($0, e) { skipping = 0; done = 1 }
      ' "$file" >"$tmp"
      cat "$tmp" >"$file"
      rm -f "$tmp"
    fi
    return 0
  fi
  act "appended the block to $rel"
  CHANGED=1
  if [ "$DRY" = "0" ]; then
    local sep=0
    [ -s "$file" ] && sep=1
    {
      [ "$sep" = "1" ] && printf '\n'
      cat "$block"
    } >>"$file"
  fi
  return 0
}

# ensure_line FILE LINE: append LINE to FILE (created if needed) unless it is already there.
ensure_line() {
  local file="$1" line="$2" rel
  rel="${file#"$ROOT"/}"
  if [ -f "$file" ] && grep -qxF "$line" "$file"; then
    say "unchanged: $rel already has: $line"
    return 0
  fi
  act "added to $rel: $line"
  CHANGED=1
  if [ "$DRY" = "0" ]; then
    if [ -s "$file" ] && [ "$(tail -c1 "$file" | wc -l)" -eq 0 ]; then printf '\n' >>"$file"; fi
    printf '%s\n' "$line" >>"$file"
  fi
  return 0
}

# merge_hook SETTINGS EVENT MATCHER COMMAND SIGNATURE: add one command hook to .claude/settings.json
# unless a command containing SIGNATURE is already registered under EVENT. Refuses to touch invalid JSON.
merge_hook() {
  local settings="$1" event="$2" matcher="$3" command="$4" signature="$5" rel out
  rel="${settings#"$ROOT"/}"
  if ! command -v node >/dev/null 2>&1; then
    say "SKIPPED $rel: node is not on PATH, so the $event hook was not wired"
    return 0
  fi
  out="$(node - "$settings" "$event" "$matcher" "$command" "$signature" "$DRY" <<'NODE'
const fs = require("fs");
const [file, event, matcher, command, signature, dry] = process.argv.slice(2);
let cfg = {};
let existed = false;
try {
  const raw = fs.readFileSync(file, "utf8");
  existed = true;
  try { cfg = JSON.parse(raw); } catch { console.log("INVALID"); process.exit(0); }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) { console.log("INVALID"); process.exit(0); }
} catch { /* no file yet */ }
if (cfg.hooks !== undefined && (typeof cfg.hooks !== "object" || cfg.hooks === null || Array.isArray(cfg.hooks))) { console.log("INVALID"); process.exit(0); }
cfg.hooks = cfg.hooks || {};
if (cfg.hooks[event] !== undefined && !Array.isArray(cfg.hooks[event])) { console.log("INVALID"); process.exit(0); }
const groups = cfg.hooks[event] || [];
const has = groups.some((g) => g && Array.isArray(g.hooks) && g.hooks.some((h) => h && typeof h.command === "string" && h.command.includes(signature)));
if (has) { console.log("PRESENT"); process.exit(0); }
const group = { hooks: [{ type: "command", command }] };
if (matcher) group.matcher = matcher;
groups.push(group);
cfg.hooks[event] = groups;
if (dry !== "1") {
  fs.mkdirSync(require("path").dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
}
console.log(existed ? "UPDATED" : "CREATED");
NODE
)"
  case "$out" in
    PRESENT) say "unchanged: $rel already wires the $event hook" ;;
    UPDATED) act "added the $event hook to $rel (existing settings kept)"; CHANGED=1 ;;
    CREATED) act "created $rel with the $event hook"; CHANGED=1 ;;
    *) say "SKIPPED $rel: it is not a valid JSON object (or its hooks entry is malformed), so it was left untouched; wire the $event hook by hand" ;;
  esac
  return 0
}

# remove_hook SETTINGS EVENT SIGNATURE: delete the command hooks under EVENT whose command contains SIGNATURE (and any
# group or event list that this empties). Used when an earlier run wired a hook that this run now skips. Never touches
# a file that is not a valid JSON object.
remove_hook() {
  local settings="$1" event="$2" signature="$3" rel out
  rel="${settings#"$ROOT"/}"
  [ -f "$settings" ] || return 0
  command -v node >/dev/null 2>&1 || return 0
  out="$(node - "$settings" "$event" "$signature" "$DRY" <<'NODE'
const fs = require("fs");
const [file, event, signature, dry] = process.argv.slice(2);
let cfg;
try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); } catch { console.log("INVALID"); process.exit(0); }
if (!cfg || typeof cfg !== "object" || Array.isArray(cfg) || !cfg.hooks || !Array.isArray(cfg.hooks[event])) { console.log("NONE"); process.exit(0); }
let removed = 0;
const groups = [];
for (const g of cfg.hooks[event]) {
  if (!g || !Array.isArray(g.hooks)) { groups.push(g); continue; }
  const keep = g.hooks.filter((h) => !(h && typeof h.command === "string" && h.command.includes(signature)));
  removed += g.hooks.length - keep.length;
  if (keep.length) groups.push({ ...g, hooks: keep });
}
if (!removed) { console.log("NONE"); process.exit(0); }
if (groups.length) cfg.hooks[event] = groups; else delete cfg.hooks[event];
if (!Object.keys(cfg.hooks).length) delete cfg.hooks;
if (dry !== "1") fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
console.log("REMOVED");
NODE
)"
  case "$out" in
    REMOVED) act "removed the $event hook this kit wired in $rel earlier (a user-level one is wired now: one wiring, never both)"; CHANGED=1 ;;
    INVALID) say "WARNING: $rel is not a valid JSON object, so an earlier $event hook of this kit could not be removed from it." ;;
  esac
  return 0
}

KIT_DEST="$ROOT/.llm-bus/kit"

# 1. Instruction blocks.
BLOCK_BEGIN="<!-- BEGIN llm-bus block -->"
BLOCK_END="<!-- END llm-bus block -->"
if [ "$DO_ADMIN" = "1" ]; then
  MAIN_BLOCK="$KIT_DIR/instructions/CLAUDE.md.admin-block.md"
  AGENTS_BLOCK="$KIT_DIR/instructions/CLAUDE.md.admin-block.md"
else
  MAIN_BLOCK="$KIT_DIR/instructions/CLAUDE.md.block.md"
  AGENTS_BLOCK="$KIT_DIR/instructions/AGENTS.md.block.md"
fi
if [ "$DO_CLAUDE_MD" = "1" ]; then
  if [ "$DO_ADMIN" = "0" ] && [ -f "$ROOT/CLAUDE.md" ] && grep -qF "$BLOCK_BEGIN" "$ROOT/CLAUDE.md"; then
    CURRENT_BLOCK="$(awk -v b="$BLOCK_BEGIN" -v e="$BLOCK_END" '
      index($0, b) { on = 1 }
      on { print }
      index($0, e) { on = 0 }
    ' "$ROOT/CLAUDE.md")"
    if [ "$CURRENT_BLOCK" = "$(cat "$KIT_DIR/instructions/CLAUDE.md.admin-block.md")" ]; then
      say "WARNING: CLAUDE.md holds the lead block and this run replaces it with the standard block."
      say "         To keep the lead block out of the committed file, re-run with --admin-local (it goes in CLAUDE.local.md)."
    fi
  fi
  upsert_block "$ROOT/CLAUDE.md" "$MAIN_BLOCK" "$BLOCK_BEGIN" "$BLOCK_END"
  if [ "$DO_ADMIN_LOCAL" = "1" ]; then
    LEAD_BLOCK="$(mktemp "${TMPDIR:-/tmp}/llm-bus-lead.XXXXXX")"
    trap 'rm -f "$LEAD_BLOCK"' EXIT
    sed -e 's/BEGIN llm-bus block/BEGIN llm-bus lead block/' -e 's/END llm-bus block/END llm-bus lead block/' \
      "$KIT_DIR/instructions/CLAUDE.md.admin-block.md" >"$LEAD_BLOCK"
    upsert_block "$ROOT/CLAUDE.local.md" "$LEAD_BLOCK" "<!-- BEGIN llm-bus lead block -->" "<!-- END llm-bus lead block -->"
    ensure_line "$ROOT/.gitignore" "CLAUDE.local.md"
  fi
fi
if [ "$DO_AGENTS_MD" = "1" ]; then
  upsert_block "$ROOT/AGENTS.md" "$AGENTS_BLOCK" "$BLOCK_BEGIN" "$BLOCK_END"
fi

# 2. Reconcile hook files (used by the git hook and the Claude hook) and the git pre-commit hook.
if [ "$DO_GIT_HOOK" = "1" ] || [ "$DO_CLAUDE_HOOKS" = "1" ]; then
  copy_file "$KIT_DIR/hooks/reconcile-hook.mjs" "$KIT_DEST/hooks/reconcile-hook.mjs"
  if [ ! -f "$ROOT/llm-bus.config.json" ]; then
    act "seeded llm-bus.config.json (edit project and sequences to match your repo; it holds no token)"
    CHANGED=1
    if [ "$DRY" = "0" ]; then cp "$KIT_DIR/hooks/llm-bus.config.json.example" "$ROOT/llm-bus.config.json"; fi
  else
    say "unchanged: llm-bus.config.json already exists"
    if ! grep -q '"project"' "$ROOT/llm-bus.config.json"; then
      say "it names no \"project\": add the slug of this repo's project if your key reaches several, or numbers are not checked"
    fi
  fi
  ensure_line "$ROOT/.gitignore" ".llm-bus/*.log"
fi
if [ "$DO_GIT_HOOK" = "1" ]; then
  HOOKS_PATH="$(git -C "$ROOT" rev-parse --git-path hooks)"
  case "$HOOKS_PATH" in
    /*) HOOKS_DIR="$HOOKS_PATH" ;;
    *) HOOKS_DIR="$ROOT/$HOOKS_PATH" ;;
  esac
  DEST="$HOOKS_DIR/pre-commit"
  if [ -f "$DEST" ] && ! cmp -s "$KIT_DIR/hooks/pre-commit" "$DEST" && ! grep -q "LLM Bus pre-commit hook" "$DEST"; then
    say "SKIPPED the git hook: $DEST already exists and is not this kit's."
    say "         To chain it, add this line to that hook: .llm-bus/kit/hooks/pre-commit"
    copy_file "$KIT_DIR/hooks/pre-commit" "$KIT_DEST/hooks/pre-commit" exec
  elif [ -f "$DEST" ] && cmp -s "$KIT_DIR/hooks/pre-commit" "$DEST"; then
    say "unchanged: git pre-commit hook"
  else
    act "installed the git pre-commit hook at $DEST"
    CHANGED=1
    if [ "$DRY" = "0" ]; then
      mkdir -p "$HOOKS_DIR"
      cp "$KIT_DIR/hooks/pre-commit" "$DEST"
      chmod +x "$DEST"
    fi
  fi
fi

SETTINGS="$ROOT/.claude/settings.json"
if [ "$DO_CLAUDE_HOOKS" = "1" ]; then
  copy_file "$KIT_DIR/hooks/claude-posttooluse.mjs" "$KIT_DEST/hooks/claude-posttooluse.mjs"
  # The command is stored literally: $CLAUDE_PROJECT_DIR is expanded later, by Claude Code.
  # shellcheck disable=SC2016
  merge_hook "$SETTINGS" PostToolUse "Write|Edit|MultiEdit" \
    'node "$CLAUDE_PROJECT_DIR/.llm-bus/kit/hooks/claude-posttooluse.mjs"' "claude-posttooluse.mjs"
fi

# 3. Waiter.
if [ "$DO_WAITER" = "1" ]; then
  copy_file "$KIT_DIR/waiter/waiter.cjs" "$KIT_DEST/waiter/waiter.cjs" exec
  copy_file "$KIT_DIR/waiter/session-lock.cjs" "$KIT_DEST/waiter/session-lock.cjs"
  copy_file "$KIT_DIR/waiter/llm-bus-waiter.service" "$KIT_DEST/waiter/llm-bus-waiter.service"
  copy_file "$KIT_DIR/waiter/com.llm-bus.waiter.plist" "$KIT_DEST/waiter/com.llm-bus.waiter.plist"
  copy_file "$KIT_DIR/waiter/README.md" "$KIT_DEST/waiter/README.md"
  # The cursor, its .runs file and the .<pid>.tmp files written beside it, and the session lock, are machine state.
  ensure_line "$ROOT/.gitignore" ".llm-bus-waiter.cursor*"
  ensure_line "$ROOT/.gitignore" ".llm-bus/waiter.cursor*"
  ensure_line "$ROOT/.gitignore" ".llm-bus/session.lock"
  # shellcheck disable=SC2016
  merge_hook "$SETTINGS" SessionStart "" \
    'node "$CLAUDE_PROJECT_DIR/.llm-bus/kit/waiter/session-lock.cjs" start || true' "session-lock.cjs"
  # shellcheck disable=SC2016
  merge_hook "$SETTINGS" SessionEnd "" \
    'node "$CLAUDE_PROJECT_DIR/.llm-bus/kit/waiter/session-lock.cjs" end || true' "session-lock.cjs"
fi

# 4. Keep-working mode.
if [ "$DO_KEEP" = "1" ]; then
  for f in stop-hook.cjs toggle.cjs resolve-root.cjs context-file.cjs statusline.cjs; do
    copy_file "$KIT_DIR/keep-working/$f" "$KIT_DEST/keep-working/$f"
  done
  # Which Stop hooks are already wired, read from the same settings files as `toggle.cjs preflight`: the user file (in
  # CLAUDE_CONFIG_DIR when that is set), the project's .claude/settings.local.json, and this project's .claude/settings.json.
  # A hook is the kit's only if its path ends in (/)keep-working/stop-hook.cjs, the file exists and it reads keep-working.on;
  # any other stop-hook.cjs is another tool's. The project's own settings.json is the file this installer edits, so a kit hook
  # there is ours and is not counted: only another tool's hook in it is.
  KIT_SRC=""
  OTHER_STOPS=""
  if command -v node >/dev/null 2>&1; then
    STOP_SCAN="$(node - "$ROOT" "$HOME" "${CLAUDE_CONFIG_DIR:-}" <<'NODE'
const fs = require("fs");
const path = require("path");
const [root, home, cfgEnv] = process.argv.slice(2);
const cfg = cfgEnv || path.join(home, ".claude");
const userLabel = cfgEnv ? path.join(cfg, "settings.json") : "~/.claude/settings.json";
const sources = [
  [userLabel, path.join(cfg, "settings.json"), true],
  [".claude/settings.local.json", path.join(root, ".claude", "settings.local.json"), true],
  [".claude/settings.json", path.join(root, ".claude", "settings.json"), false],
];
const unquote = (t) => t.replace(/^["']+|["']+$/g, "");
const resolve = (t) => t.replace(/^~(?=\/)/, home).replace(/\$\{?HOME\}?/g, home).replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, root);
// Quote-aware: a quoted path with a space ("$HOME/My Tools/keep-working/stop-hook.cjs") is one token, not two.
const tokens = (c) => Array.from(c.matchAll(/"([^"]+)"|'([^']+)'|(\S+)/g), (m) => unquote(m[1] || m[2] || m[3]));
const ours = (c) => tokens(c).some((t) => /(^|\/)keep-working\/stop-hook\.cjs$/.test(t));
const isKit = (c) => tokens(c).some((t) => {
  if (!/(^|\/)keep-working\/stop-hook\.cjs$/.test(t)) return false;
  try { return fs.readFileSync(resolve(t), "utf8").includes("keep-working.on"); } catch { return false; }
});
for (const [label, file, countKit] of sources) {
  let cfgJson;
  try { cfgJson = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
  const groups = (cfgJson && cfgJson.hooks && Array.isArray(cfgJson.hooks.Stop)) ? cfgJson.hooks.Stop : [];
  const cmds = groups.flatMap((g) => (g && Array.isArray(g.hooks) ? g.hooks : []).map((h) => h && h.command).filter((c) => typeof c === "string" && c.includes("stop-hook.cjs")));
  for (const c of cmds) {
    if (isKit(c)) { if (countKit) console.log("kit\t" + label); }
    else if (!countKit && ours(c)) continue;
    else console.log("other\t" + label + "\t" + c);
  }
}
NODE
)"
    KIT_SRC="$(printf '%s\n' "$STOP_SCAN" | awk -F'\t' '$1=="kit"{print $2; exit}')"
    OTHER_STOPS="$(printf '%s\n' "$STOP_SCAN" | awk -F'\t' '$1=="other"{print $2 "\t" $3}')"
  fi
  if [ "$DO_STOP_HOOK" = "0" ]; then
    say "skipped the Stop hook (--no-stop-hook)"
    remove_hook "$SETTINGS" Stop "keep-working/stop-hook.cjs"
  else
    if [ -n "$OTHER_STOPS" ]; then
      while IFS=$'\t' read -r OLABEL OCMD; do
        [ -n "$OLABEL" ] || continue
        say "WARNING: $OLABEL wires another stop-hook.cjs, not this kit's: $OCMD"
        say "         That other hook is not this kit's, so it may not read keep-working.on, and two Stop hooks may both act"
        say "         on a session; check what it does, or remove it from $OLABEL."
      done <<<"$OTHER_STOPS"
    fi
    if [ -n "$KIT_SRC" ]; then
      say "SKIPPED the Stop hook: $KIT_SRC already wires this kit's keep-working/stop-hook.cjs (one wiring, never both)"
      remove_hook "$SETTINGS" Stop "keep-working/stop-hook.cjs"
    else
      # shellcheck disable=SC2016
      merge_hook "$SETTINGS" Stop "" \
        'node "$CLAUDE_PROJECT_DIR/.llm-bus/kit/keep-working/stop-hook.cjs" || true' "keep-working/stop-hook.cjs"
    fi
  fi
  ensure_line "$ROOT/.gitignore" ".claude/keep-working.on"
  if [ "$DO_CLAUDE_MD" = "1" ]; then
    upsert_block "$ROOT/CLAUDE.md" "$KIT_DIR/instructions/keep-working.block.md" \
      "<!-- BEGIN llm-bus keep-working -->" "<!-- END llm-bus keep-working -->"
  fi
  if [ "$DO_AGENTS_MD" = "1" ]; then
    upsert_block "$ROOT/AGENTS.md" "$KIT_DIR/instructions/keep-working.block.md" \
      "<!-- BEGIN llm-bus keep-working -->" "<!-- END llm-bus keep-working -->"
  fi
fi

echo ""
if [ "$DRY" = "1" ]; then
  say "dry run complete. Re-run without --dry-run to apply."
elif [ "$CHANGED" = "0" ]; then
  say "nothing to change: this repo is already set up."
else
  say "done."
fi
say "NEXT: connect the agent to the bus by OAuth sign-in, in your agent's own connector settings:"
say "      https://llm-bus.com/start"
say "      (This installer never asks for or stores a token. The optional git hook and waiter read"
say "      LLM_BUS_TOKEN from your environment if you set one, and do nothing without it."
say "      To get one: app.llm-bus.com, your project, the agent's page, Connect card.)"
if [ "$DO_WAITER" = "1" ]; then
  say "      Waiter: to keep a lead running on a machine that stays up, follow .llm-bus/kit/waiter/README.md"
  say "      (the systemd and launchd templates, the token file, the session lock). Restart Claude Code sessions"
  say "      so the session-lock hooks load."
fi
if [ "$DO_KEEP" = "1" ]; then
  say "      Restart Claude Code sessions so the Stop hook loads; keep-working mode starts OFF."
fi
if [ "$DO_ADMIN_LOCAL" = "1" ]; then
  say "      The lead block is in CLAUDE.local.md (gitignored): it applies to this checkout only. Codex and Cursor"
  say "      do not read it; use --admin and AGENTS.md for those."
fi
