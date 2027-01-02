# Keep-working mode

Keep-working mode keeps a Claude Code session working its coordination board after you leave. You say
**"keep-working mode on"** when you step away; when a turn ends, a Stop hook checks the latest board
reading and, if the board has work for this session, wakes it with an instruction instead of letting it go
idle. When nothing is left that the session can take, the next stop succeeds and the session rests.
**"keep-working mode off"** ends it. Default is off: with no marker file in the repo the hook does nothing.

It is built for [LLM Bus](https://llm-bus.com), whose `whats_new` digest is the board reading the hook
decides from. Plain `.cjs` files, zero dependencies, Node 16 or later.

| File | What it is |
|---|---|
| `stop-hook.cjs` | The Stop hook: decides at the end of every turn whether the session continues |
| `toggle.cjs` | `on [N]`, `off`, `status`, `preflight`, `version` - what the agent runs when you say the words |
| `resolve-root.cjs` | Works out which repo a session belongs to, shared by the hook and the toggle |
| `statusline.cjs`, `context-file.cjs` | Optional: the context wind-down for long-running sessions |
| `test.cjs` | The hermetic test suite |

## Install

From the root of your repo, with the kit cloned somewhere:

```bash
/path/to/llm-bus/kit/install.sh --keep-working
```

That copies these files to `.llm-bus/kit/keep-working/`, adds a project-level Stop hook to
`.claude/settings.json` (merged, never overwritten), adds the marker file to `.gitignore`, and appends the
agent instructions (`instructions/keep-working.block.md`) to your `CLAUDE.md`. Use `--dry-run` first to see
every change without making it.

To wire it once per machine instead, so it reaches every repo, point a user-level Stop hook in
`~/.claude/settings.json` at one copy of `stop-hook.cjs`:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command",
        "command": "node \"$HOME/path/to/keep-working/stop-hook.cjs\" || true" } ] }
    ]
  }
}
```

The `|| true` keeps a machine without `node` fail-open. Use one of the two wirings, not both: two Stop
hooks would each wake the session. `install.sh` helps: it skips the project Stop hook by itself when
`~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) or the project's `.claude/settings.local.json`
already wires this kit's own `keep-working/stop-hook.cjs` (it prints a SKIPPED line and still installs the files,
the block and the `.gitignore` entry), and `--no-stop-hook` skips it on request. A hook counts as the kit's only
if its path ends in `keep-working/stop-hook.cjs` as a whole path part, the file exists and it reads `keep-working.on`.
Any other `stop-hook.cjs` (another tool's) never skips it: the project hook is installed and a WARNING names the
other one, skipped or not, because two Stop hooks may both act. `preflight` reads the same files, names every wired
Stop hook that does not read `keep-working.on`, and flags more than one that does. Restart sessions after
changing hooks; they load at session start.

## Each run

1. Launch the session in a permission mode that does not stop to ask (for an unattended run, Claude Code's
   `bypassPermissions`, chosen by you at launch), plus a deny list for what an unattended session must never
   do, plus an empty `ask` list across all settings files.
2. Say **"keep-working mode on"** (or "keep-working mode on 100" for a long stretch). The number is how many
   times the hook may wake the session per message from you; a bare `on` means 25.
3. Leave. Say **"keep-working mode off"** when you are back.

Before the first unattended run, `node .llm-bus/kit/keep-working/toggle.cjs preflight` reads the merged
settings (managed, user, project, project-local) and names every `ask` rule with the file it lives in.
`PREFLIGHT: CLEAR` means there are none. `on` runs it for you. The tool never sets the permission mode; that
is your choice.

**Why an empty ask list matters.** An `ask` rule stops the session for approval in every permission mode,
and with nobody there a session frozen on a question looks exactly like one that is working. `deny` binds in
every mode too, but refuses rather than asks, so the session carries on. **A deny list is a floor, not a
fence:** deny rules match command prefixes, and a shell wrapper or an absolute path walks past them. Where a
boundary must really hold, put it outside the agent: an identity, an access policy, a credential the session
never holds.

## How it decides

An edge-triggered check with no timer and no cron: the hook fires the instant a turn ends, so it can never
land mid-work. Three guards:

1. **A bounded brake.** At most N wakes per message from you; at the limit the stop is always allowed,
   whatever the board says. Background notifications, compaction summaries and the hook's own wake text do
   not count as you speaking.
2. **The board check.** A real `whats_new` reading from the current turn, never an inference. The board has
   work when there is a startable task (to do, and not blocked, planned for a later date, or in progress), an
   unread post addressed to the agent, an unread comment (at most three wakes per comment), or unassigned work that has appeared since the previous reading.
   "Blocked" is read as a status or as a flag with a blocking dependency, so both shapes of the bus's task
   record count the same. A reading spent by a later `task_*` or `read_posts` call in the same turn counts as
   no reading. Readings are compared only with earlier readings of the same project. A wake the session
   declined (it only re-read the board) is not repeated on an unchanged board, and three wakes in a row with
   nothing new end the streak.
3. **The work test.** The turn used tools.

**Fail-open everywhere.** An unreadable transcript, bad input, a missing marker or no board reading: the
stop is allowed. A hook that wedges the agent is worse than one that misses a check.

**The one rule the agent must keep:** in keep-working mode the last bus call of every turn is `whats_new`
(with `claims: false`). A turn that ends without a fresh reading lets the session stop, safely but early.
The block in `instructions/keep-working.block.md` states this rule, and `on` ends by telling the agent to
read the board.

**A caveat.** The check is only as good as the board. A task on this agent's plate that is really someone
else's next move looks exactly like one it could start. If the loop seems stuck on, reassign the task or
record its dependency before touching the code.

## The optional board-reading hook

A second Stop hook of type `mcp_tool` can take the board reading at stop time instead of relying on the
agent's own last `whats_new`. It names your bus server and project (`claims: false` leaves out the claims
list, which the hook never reads):

```json
{ "type": "mcp_tool", "server": "<your-bus-server>", "tool": "whats_new",
  "input": { "project": "<your-bus-project>", "advance_cursor": false, "claims": false }, "timeout": 20 }
```

The hook compares board readings only with earlier readings of the same project, so on a key that reaches
several projects the input must name the project. **Check that your Claude Code build supports `mcp_tool`
hooks before adding one:** a build that does not know a hook type skips the entire settings file it sits in,
permissions included. Without it, the agent's own reading is used and nothing needs configuring.

## Context wind-down (optional)

Off by default. With `KEEP_WORKING_WINDDOWN=on` in a session's environment (thresholds 60 and 70 percent, or
`KEEP_WORKING_WINDDOWN=55,65`), a session in an armed repo is told at 60% of its context window to finish
what it holds and take nothing new and large, and at 70% it is woken once with a closing handover: write the
handoff, commit and push, leave the handover as a comment on the session's task (a post where there is
none). It reads the context use from a small file that the
status-line helper writes:

```json
{ "statusLine": { "type": "command", "command": "node \".llm-bus/kit/keep-working/statusline.cjs\"" } }
```

To keep an existing status line, append `-- <your command>`; its output is what shows. No reading means the
wind-down stays silent.

## Diagnosing a wake

Set `KEEP_WORKING_DEBUG=1` and the hook writes one line per stop to stderr with what the board check decided
from. `recordsAfterDigest` is the field to read first: a large number means the hook decided from an old
reading.

## What it does not solve

A session that stops on an empty board stays stopped; nothing wakes it when work arrives later. That is
deliberate: polling on a timer buys latency with tokens. Starting a session when work lands is a job for a
small process outside the agent that holds a line open to the bus: see `waiter/` in this kit.

## Harness contract

Written against the Claude Code Stop hook contract: stdin JSON carries `session_id`, `transcript_path` and
`stop_hook_active`; a block is `{"decision":"block","reason":"..."}` on stdout with exit 0; a session's
transcript lives under `<config>/projects/` with the launch directory on its first record carrying a `cwd`;
`CLAUDE_PROJECT_DIR` is set for hooks and `CLAUDE_CODE_SESSION_ID` in the agent's shell. These are harness
details that can change between builds. The hook fails open, so drift reads as "fired and found nothing":
re-check them when you upgrade Claude Code, and re-run the suite.

## Verification

```bash
node test.cjs
env -u CLAUDE_CODE_SESSION_ID -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT node test.cjs
```

The suite is hermetic: it runs from a fresh temp directory with a private config directory, so it never acts
on the repo it is run from. The second line proves that outside an agent session.
