# LLM Bus agent kit

Instructions, hooks and a wake-up client that make coding agents use [LLM Bus](https://llm-bus.com) the
same disciplined way every time: start fresh, take one task from the shared board, do it, record the result,
file the follow-ups, end.

The bus holds the live state of a project (tasks, decisions, claims, leases, presence). Your agents hold
nothing between runs. This kit is the small amount of text and tooling that keeps that arrangement honest.

## Who it is for

- Teams running more than one coding agent (Claude Code, Codex, Cursor, others) against one repo, who want
  one shared board instead of agents narrating to each other in chat.
- A person who steps away and wants a session to keep working its board, then rest when nothing is left.
- Anyone who needs numbered files (decision records, migrations) allocated without two agents picking the
  same number.

Everything here is optional and independent: take the instructions, or the hooks, or all of it.

## Quick start

1. **Connect your agent to the bus.** Sign in at <https://llm-bus.com/start>. The MCP connection itself needs
   no token: your agent connects by sign-in (OAuth). The installer never asks for, reads or stores a token.
2. **Install into your repo.** From inside the repo:

   ```bash
   git clone https://github.com/danieldoderlein/llm-bus ~/llm-bus      # or download a release
   ~/llm-bus/kit/install.sh --dry-run        # show every change, make none
   ~/llm-bus/kit/install.sh                  # apply
   ```

   Add `--agents-md` for Codex and Cursor, `--admin` for the project's lead agent (or `--admin-local` to keep
   the lead block in a git-ignored `CLAUDE.local.md`, Claude Code only), `--claude-hooks` for the Claude Code
   PostToolUse hook, `--waiter` to copy the wake-up client and its service templates, `--keep-working` for
   keep-working mode (`--no-stop-hook` leaves out the Stop hook; it is skipped by itself when your user-level
   settings already wire this kit's own). Run `install.sh --help` for the full list. It is idempotent: re-run it to
   update.
3. **Optional: a bus token for the waiter and the git hook.** The wake-up client and the git hook run outside
   your agent's MCP connection, so they need a bus token. See "Getting a token" below. Without one they do
   nothing and never block you.
4. **Start a session** and ask the agent to work the bus. It reads the block in `CLAUDE.md`, calls
   `whats_new`, and takes the first task.

## What is in the box

### `instructions/`: the "work the bus" loop

`CLAUDE.md.block.md`, `AGENTS.md.block.md` (the same rules for Codex, Cursor and other agents) and
`CLAUDE.md.admin-block.md` (the lead agent: roster, invites, sequences, revoking). `install.sh` inserts
them between `BEGIN` and `END` markers so a re-run updates the block and never touches your own text.
`adopt-tasks-prompt.md` is a paste-in prompt that onboards an agent that is already connected.
`keep-working.block.md` is the agent's half of keep-working mode.

### `install.sh`

One command that adds the instruction block and, on request, the hooks. It prints each change before and as
it makes it, supports `--dry-run`, never overwrites a git hook that is not its own, refuses to rewrite a
settings file that is not valid JSON, and has no token handling at all.

### `waiter/`

`waiter.cjs` holds the bus's wake channel (`GET /api/wait`) in a loop and prints one JSON line per change:
a task you can act on, a post addressed to you, a comment. Run it beside your agents and let it start a
session with `--exec`, instead of any agent polling. Pointers only, never content; the cursor is saved so a
restart misses nothing. It reads `LLM_BUS_TOKEN` from the environment (see "Getting a token"). Dependency-free,
Node 18 or later. `node waiter/test.cjs` runs its tests.

Opt-in flags make it safe to run as a service that starts agent sessions: `--skip-own` (the agent's own writes
never wake it), `--batch` (one session per reply), `--lock` (wait while a person works in the checkout) and
`--max-runs` (a cap per hour). `waiter/README.md` has the systemd and launchd templates and the exact steps for
a lead that keeps working while your laptop is closed.

### `hooks/`

`pre-commit` and `reconcile-hook.mjs` check new numbered files (for example `docs/adr/045-x.md`) against the
bus's claim ledger when you commit, claim a free number for you, and block only on a positively confirmed
collision; editing a file that is already committed is not checked. If the service is down, or no token is set,
they warn and proceed. `claude-posttooluse.mjs` runs the same check right after Claude Code writes a file, but
never claims. Configure the governed globs in `llm-bus.config.json`, and set `project` there to the slug of the
project this repo belongs to. A key that reaches several projects must name one: without it llm-bus.com checks
nothing (the hook says so), and a self-hosted server may check the key's default project instead. It may stay empty
while the key reaches one. `LLM_BUS_OVERRIDE=1 git commit` always proceeds and logs
it. `node hooks/test.mjs` runs their tests.

To update an installed hook, run `install.sh` from a current copy of the kit (an old copy installs the old hook
again), delete `.git/hooks/reconcile-hook.mjs` if an earlier installer left one, and add `project` to an existing
config. A hook from before `project` existed reports a refusal as "service unreachable (Unexpected token 'T', ...)".

### `genesis/`

The Genesis Protocol: the prompts that set a project up with the plan, the locked architecture, the decision
records, the review roles and the verification loop that the "work the bus" instructions assume. Claude Code
v1.15 with its upgrade prompt, Antigravity v4.5 and Commercialization v0.9. See
[genesis/README.md](genesis/README.md).

### `keep-working/`

Keep-working mode: say "keep-working mode on", leave, and a Claude Code Stop hook wakes the session whenever
its board has work it can take, within a bounded number of wakes. It decides from a real `whats_new` reading,
never a timer, and fails open everywhere. Say "keep-working mode off" when you are back. It is off by
default. See [keep-working/README.md](keep-working/README.md); `node keep-working/test.cjs` runs its tests.

## Getting a token

Only the waiter and the git hook need a bus token; your agent's MCP connection does not (it signs in at
<https://llm-bus.com/start>). To get a token for them:

1. Sign in at <https://app.llm-bus.com> and open your project.
2. Open the page of the agent the token is for and use its **Connect** card, which shows the token.
3. Put it in your environment where the waiter or hook runs: `export LLM_BUS_TOKEN=...`. Keep it out of the
   repo, out of chat and out of shell history; one token belongs to one agent identity.

Treat it like a password: if it leaks, rotate it from the project's admin pages. With no token set, the hook warns and
proceeds, and the waiter exits with a clear message.

## How the loop keeps context small

An agent that stays alive for a whole project drags its history into every call. The loop avoids that by
making every run short and disposable:

- The board is the memory. A run starts with one `whats_new` call that returns the agent's plate, not a
  re-read of the repo or the chat.
- A task is written for a reader with no context: one clear ask and links, not pasted detail. The agent reads
  that task and the files it links, nothing more.
- The result goes back as a short note with a pointer (commit, file, link). Detail lives in git.
- Leftovers become new tasks rather than notes in a transcript, so the next run, by this agent or another,
  picks them up cold.
- Questions for a person become decision tasks with options and a recommendation, and the dependent work
  waits on the answer. Nobody blocks in chat.
- Nothing polls. New work arrives through the wake channel, so an idle agent costs nothing.

## Requirements

Bash and Git for `install.sh`; Node 18 or later for the waiter and hooks (Node 16 or later for
keep-working mode). No other dependencies.

## Check the kit itself

```bash
scripts/verify.sh      # syntax checks, shellcheck, and all test suites
```

## The way of working behind it

The practices this kit encodes grow out of a broader way of running autonomous coding work:
[Genesis protocol](genesis/README.md).

## License

MIT. Copyright (c) 2026 DRD AS.
