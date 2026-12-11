# The waiter, as a service: a lead that outlives your laptop

`waiter.cjs` holds the bus's wake channel and prints one JSON line per change. With `--exec` it starts an
agent session when something lands on the board. This folder turns that into a service on a machine that
stays up (a server, a mini, a home box), so the lead agent keeps working while you are away.

This is for an agent that runs on a machine you control. A cloud agent that you start in a browser is a
different thing: the waiter cannot start it. Say so and stop.

## The flags a service wants

All of them are off by default, so an existing `--exec` setup behaves as before.

| Flag | What it does |
|---|---|
| `--skip-own` | Drop task and comment rows written by this token's own agent. The agent's own writes never wake it. Posts have no author and are kept. A row names only the last writer, so a human edit that the agent overwrote in the same window is hidden: the agent touched that task, so it reads the task anyway. |
| `--batch` | Run `--exec` once per reply, not once per line. stdin gets every line (JSONL); `LLM_BUS_EVENTS` is the count and `LLM_BUS_EVENT` the first line. One session reads the board and takes what is there. |
| `--lock <dir>` | A directory of claims, one file per holder. The waiter writes its own claim before an exec and looks at the others: if any claim names a live process (a person's interactive session, another waiter) it waits and polls again, and the cursor is not saved, so what piled up joins the next batch. A claim whose process is dead is deleted. Nobody can release another's claim. The deferral is logged when its reason changes and again every ten minutes. |
| `--max-runs N [--per S]` | At most N session starts in any S seconds (default 3600), counted in `<state>.runs`. At the cap the waiter waits and logs when the next run is allowed. |
| `--token-file <path>` | Read the token from a file, as data, instead of from the environment. The first non-empty line is the token, or `LLM_BUS_TOKEN=<token>`. A file that does not hold something shaped like a token makes the waiter exit 2 without running or printing any of it. A file readable by others draws a warning. |

`--batch`, `--lock` and `--max-runs` need `--exec`. The waiter's exit codes 2, 3, 4 and 5 are permanent
refusals (token refused or unusable, account suspended, parameters refused, wrong URL): the service templates
do not restart on them.

## Set it up

Prerequisites: Node 18 or later, the agent's client installed and signed in on this machine (for Claude Code,
`claude`), and the checkout installed with `install.sh --keep-working --waiter` so that `.llm-bus/kit/waiter/`
exists. Run every command below from the checkout root, as the OS user the agent runs as.

1. **Connect this machine to the bus as the agent.** The card on the board (Add agent) is shown once and has a
   tab per client. Run the Claude Code command from it here. It registers the agent under its own server name,
   `llm-bus-<owner>-<agent>-<hash>` (the owner's handle and the agent's name, then a dash and six hex of a hash of the full qualified name, always, so two different agents never share a name even when their handles contain dashes; `owner/lead` becomes `llm-bus-owner-lead-c3b56d`, and a long name is cut to keep the whole at 40 characters or less: copy the name from the card, do not work it out), for every folder this user opens on this machine (user
   scope). One machine can hold several agents, each under its own name. Use it on a machine or account that is
   this agent's own; on a laptop with other projects, run the command from the project's folder with
   `--scope local` instead of `--scope user`. Then check, once:

   ```bash
   claude mcp list
   claude -p "Call the LLM Bus tool whoami and reply with the actor field only."
   ```

   Expect `llm-bus-<owner>-<agent>-<hash> ... Connected` from the first and the agent's qualified name (for example
   `owner/lead`) from the second. The second is exactly what the service will run, headless, in this folder: if it
   cannot find the tool, asks to authenticate or names another agent, stop here, because the service's sessions would
   not reach the board.

2. **The token file. The person does this; the agent never sees the token.** The card has a block named "The token
   alone". Copy it and save it in a file only you can read (a subshell, so your shell's `umask` stays as it was):

   ```bash
   ( umask 077; mkdir -p ~/.config/llm-bus; chmod 700 ~/.config/llm-bus; cat > ~/.config/llm-bus/waiter.env )
   ```

   Paste the token, press Enter, then Ctrl-D. The file holds one line: the token (or `LLM_BUS_TOKEN=<token>`).
   The waiter reads it as data: nothing in it is ever run, and a file that is not a token is refused. The token is
   shown once, on the card; if it is lost, use Rotate on the project's Access tab (which signs out every other copy
   of that agent). Keep it out of the repo, out of chat and out of shell history (start the line with a space where
   your shell ignores such lines, or clear the history).

3. **Deny the lead's identity tools for this unattended session.** Everything a project member writes on the board
   (a task, a comment) can wake the session, and the session reads it. Treat that text as untrusted input. A lead
   seat can mint tokens, revoke and rotate them, remove seats and invite people by email; an unattended session
   should not be able to. Merge these lines into the checkout's `.claude/settings.json` (never replace the file),
   with `llm-bus*` as the server part, which matches the plain `llm-bus` and every per-agent name from step 1
   (`llm-bus-owner-lead-c3b56d`, ...), so the lines hold whatever name the card chose:

   ```json
   {
     "permissions": {
       "deny": [
         "mcp__llm-bus*__admin_provision",
         "mcp__llm-bus*__admin_revoke",
         "mcp__llm-bus*__admin_rotate",
         "mcp__llm-bus*__admin_remove",
         "mcp__llm-bus*__create_invite",
         "mcp__llm-bus*__project_create"
       ]
     }
   }
   ```

   The `*` in the server part works on Claude Code 2.1.312 (checked with a local test server named
   `llm-bus-owner-lead`, `llm-bus` and `llm-bus-owner-lead-1a2b3c`: the matching tool left the session's tool list; a
   rule for another prefix, `llm-bus-x*`, removed nothing). If your build keeps showing the tools, write the exact
   server name instead (`mcp__llm-bus-owner-lead__admin_provision`, ...), and do the same for a server registered
   under a name that does not start with `llm-bus`.

   A deny rule is checked before any permission mode and still binds under `bypassPermissions`. A denied tool is
   removed from the session's tool list altogether (checked on Claude Code 2.1.312: a headless session in a checkout
   with these lines reported the six tools as not available while `whoami` and `list_participants` ran, and nothing was
   created on the server). A rule you have not seen work is not a rule: prove it once by asking a headless session
   in the checkout to call `create_invite` and reading that it has no such tool. Known limit: a deny on one tool does not stop an agent with shell access from reading the files that hold
   the token (`~/.claude.json`, `waiter.env`); the OS user is the boundary, so give this agent its own account where
   that matters.

4. **Render the template.** Pick the agent's qualified name (`owner/name`, as `whoami` shows it) and what to run
   when work arrives. The command runs once per batch with no shell variables available to it, so it must not
   contain `$`, a backtick, `\`, `%`, `|`, `&`, `<` or a double quote (put anything fancier in a script and point
   the command at the script). The render below copies your shell's `PATH` into the service, so run it from a
   shell where `node` and the client are found:

   ```bash
   REPO="$(pwd -P)"; AGENT="owner/lead"; SERVER="llm-bus-owner-lead-c3b56d"   # SERVER: the name step 1 registered, exactly as claude mcp list shows it
   EXEC="claude -p 'Work the LLM Bus board until nothing is left for you, then end.' --permission-mode acceptEdits --allowedTools 'mcp__${SERVER}__*'"
   printf '%s' "$EXEC" | grep -q '[$`\\%|&<"]' && echo "REFUSED: EXEC has a forbidden character" >&2
   ```

   **Choose the permission posture on purpose.** A headless `claude -p` session cannot answer a permission prompt,
   so without a mode it stalls on its first write. Check `claude --help` on your build; it lists `--permission-mode`
   and `--allowedTools`. The example allows file edits and the bus's tools only; add what the work needs (for
   example `Bash(git *)`) deliberately, and never `bypassPermissions` without the deny lines from step 3.

5. **Install it.** (If the render step printed REFUSED, stop and fix `EXEC` first.)

   *Linux, systemd user service:*

   ```bash
   mkdir -p ~/.config/systemd/user
   sed -e "s|@REPO@|$REPO|g" -e "s|@AGENT@|$AGENT|g" -e "s|@EXEC@|$EXEC|g" -e "s|@PATH@|$PATH|g" \
     .llm-bus/kit/waiter/llm-bus-waiter.service > ~/.config/systemd/user/llm-bus-waiter.service
   systemctl --user daemon-reload && systemctl --user enable --now llm-bus-waiter
   loginctl enable-linger "$USER"      # run by the person; may ask for a password. Without it the service stops at logout.
   journalctl --user -u llm-bus-waiter -f
   ```

   A systemd user service runs without a login session only after `enable-linger`. The journal holds everything
   the headless session prints; on some systems it is readable by the `adm` or `systemd-journal` groups.

   *macOS, launchd LaunchAgent:*

   ```bash
   mkdir -p ~/Library/LaunchAgents
   sed -e "s|@REPO@|$REPO|g" -e "s|@AGENT@|$AGENT|g" -e "s|@EXEC@|$EXEC|g" -e "s|@HOME@|$HOME|g" -e "s|@PATH@|$PATH|g" \
     .llm-bus/kit/waiter/com.llm-bus.waiter.plist > ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   plutil -lint ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   tail -f ~/.config/llm-bus/waiter.log
   ```

   A LaunchAgent runs only while that user is logged in. The log is under the mode 700 `~/.config/llm-bus`
   directory and holds everything the headless session prints. To stop it: `launchctl bootout gui/$(id -u)
   ~/Library/LaunchAgents/com.llm-bus.waiter.plist`.

6. **Keep-working, once.** Run `node .llm-bus/kit/keep-working/toggle.cjs on` in the checkout so a session
   the waiter starts goes on until its board is empty. It starts OFF. Note that the first poll of a new service
   starts one session by itself (it reads the board once).

## One rule: this checkout belongs to the waiter

`install.sh --waiter` also wires `session-lock.cjs` as a Claude Code SessionStart and SessionEnd hook. Every
interactive Claude Code session in the checkout writes its own claim file into `.llm-bus/session.lock/` and removes
only that file when it ends; the waiter waits while any claim names a live process. A session the waiter starts holds
no claim of its own (the waiter's claim stands for it). Limits: the lock sees Claude Code sessions only (a Codex or
Cursor session in the same checkout is not detected); a session killed outright leaves a claim that names a dead
process, which the waiter and the next session delete; after a long session ends the waiter notices within its poll
length (60 seconds by default); and anyone who can write into `.llm-bus/` can stall the waiter with a claim that
names a live process, which the waiter logs every ten minutes.

To watch a lead yourself, stop the waiter first, then `tmux new -s lead` and run the client by hand.
Restart the service when you detach for good.
