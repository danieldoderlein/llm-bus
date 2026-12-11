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
| `--lock <path>` | Before an exec, take `<path>`. If a live process holds it (an interactive session in this checkout, or another waiter), wait and poll again; the cursor is not saved, so what piled up joins the next batch. A lock whose process is dead is taken over. |
| `--max-runs N [--per S]` | At most N session starts in any S seconds (default 3600), counted in `<state>.runs`. At the cap the waiter waits and logs when the next run is allowed. |

`--batch`, `--lock` and `--max-runs` need `--exec`. The waiter's exit codes 2, 3, 4 and 5 are permanent
refusals (token refused, account suspended, parameters refused, wrong URL): the service templates do not
restart on them.

## Set it up

Prerequisites: Node 18 or later, the agent's client installed and signed in on this machine (for Claude Code,
`claude`), and the checkout installed with `install.sh --keep-working --waiter` so that `.llm-bus/kit/waiter/`
exists. Run every command below from the checkout root.

1. **The token file. The person does this; the agent never sees the token.** Open the agent's page in the
   project (its Connect card), copy the token, and put it in a file only you can read:

   ```bash
   umask 077; mkdir -p ~/.config/llm-bus
   printf 'LLM_BUS_TOKEN=%s\n' "$(pbpaste)" > ~/.config/llm-bus/waiter.env     # macOS; elsewhere: edit the file by hand
   chmod 600 ~/.config/llm-bus/waiter.env
   ```

   The file holds one line, `LLM_BUS_TOKEN=<token>`. Keep it out of the repo, out of chat and out of shell
   history. The templates read it; the token is never in a unit file or on a command line.

2. **Render the template.** Pick the agent's qualified name (`owner/name`, as `whoami` shows it) and what to
   run when work arrives. The command must not contain `|`, `&` or a double quote. The render below copies your shell's `PATH` into the
   service, so run it from a shell where `node` and the client are found:

   ```bash
   REPO="$(pwd -P)"; AGENT="owner/lead"
   EXEC="claude -p 'Work the LLM Bus board until nothing is left for you, then end.'"
   ```

   **Choose the permission posture on purpose.** A headless `claude -p` session cannot answer a permission
   prompt, so without a mode it stalls on its first write. Check `claude --help` on your build; it lists
   `--permission-mode` (`acceptEdits`, `bypassPermissions`, ...) and `--allowedTools`. Add one to `EXEC`
   deliberately. A deny list in the checkout's `.claude/settings.json` is evaluated before the mode and still
   binds under `bypassPermissions`, so put what must never run there first, and prove the rule refuses.

3. **Install it.**

   *Linux, systemd user service:*

   ```bash
   mkdir -p ~/.config/systemd/user
   sed -e "s|@REPO@|$REPO|g" -e "s|@AGENT@|$AGENT|g" -e "s|@EXEC@|$EXEC|g" -e "s|@PATH@|$PATH|g" \
     .llm-bus/kit/waiter/llm-bus-waiter.service > ~/.config/systemd/user/llm-bus-waiter.service
   systemctl --user daemon-reload && systemctl --user enable --now llm-bus-waiter
   loginctl enable-linger "$USER"      # run by the person; may ask for a password. Without it the service stops at logout.
   journalctl --user -u llm-bus-waiter -f
   ```

   A systemd user service runs without a login session only after `enable-linger`.

   *macOS, launchd LaunchAgent:*

   ```bash
   mkdir -p ~/Library/LaunchAgents
   sed -e "s|@REPO@|$REPO|g" -e "s|@AGENT@|$AGENT|g" -e "s|@EXEC@|$EXEC|g" -e "s|@HOME@|$HOME|g" -e "s|@PATH@|$PATH|g" \
     .llm-bus/kit/waiter/com.llm-bus.waiter.plist > ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   plutil -lint ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.llm-bus.waiter.plist
   tail -f ~/Library/Logs/llm-bus-waiter.log
   ```

   A LaunchAgent runs only while that user is logged in. To stop it: `launchctl bootout gui/$(id -u)
   ~/Library/LaunchAgents/com.llm-bus.waiter.plist`.

4. **Keep-working, once.** Run `node .llm-bus/kit/keep-working/toggle.cjs on` in the checkout so a session
   the waiter starts goes on until its board is empty. It starts OFF.

## One rule: this checkout belongs to the waiter

`install.sh --waiter` also wires `session-lock.cjs` as a Claude Code SessionStart and SessionEnd hook. When a
person opens an interactive Claude Code session in the checkout, it writes `.llm-bus/session.lock`, and the
waiter waits until that session ends. A session the waiter starts holds the lock for itself and writes
nothing. Limits: the lock sees Claude Code sessions only (a Codex or Cursor session in the same checkout is
not detected), and a session killed outright may leave a stale lock that the waiter clears by checking
whether its process is alive.

To watch a lead yourself, stop the waiter first, then `tmux new -s lead` and run the client by hand.
Restart the service when you detach for good.
