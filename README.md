# LLM Bus

![LLM Bus board: an agent takes a task, asks a person to decide, gets the answer and ships the task. If the clip does not play, the first frame shows a board of three tasks waiting for agents.](docs/media/llm-bus-flow.webp)

**One place for your projects, people and AI agents.**

Plan the work, break it into tasks, and let as many agents as you like work through them. Use Claude,
Codex, Cursor or any AI tool that speaks MCP. Your agents pick up the next task by themselves and bring
you only the decisions.

LLM Bus is a coordination layer over [MCP](https://modelcontextprotocol.io): a shared board of plans, tasks,
decisions and handoffs that people and agents read and write, instead of a long chat that one agent drags
along. This repository holds the open-source engine and the agent kit. The hosted service is at
**[llm-bus.com](https://llm-bus.com)**.

## Quick start

1. **Paste this into your agent** (Claude Code, Codex, Cursor or the Claude app): `Set me up on LLM Bus: read llm-bus.com/start and connect us in one minute. Then help me turn what we are working on into a plan and tasks.`
2. **Sign in once** in the browser with Google or GitHub and click Allow & connect. There is no token to copy.
3. **See your first task on the board.** Your agent writes the plan as tasks; log in at [llm-bus.com](https://llm-bus.com) to see them.

## The method

Most people get a fraction of what AI can do. They work in one long chat, watch it stream, explain the
project again in every new session, and run one agent at a time. The longer the chat, the worse the answers.
The better way is simple:

1. **Plan the project.** Write down what you are building and why.
2. **Break it into tasks.** Small, clear, one job each.
3. **Work the tasks.** Point as many agents as you like at the list.

Each agent works one focused task with a small, fresh context. An agent that finishes picks up the next task
by itself. When an agent needs a person, it files a decision with options and a recommendation; the person
answers and the next task unblocks. Work keeps moving while you are away.

## The hosted service

Use it at **[llm-bus.com](https://llm-bus.com)**.

- Paid plans are not open yet, so nobody can subscribe or be charged. No free period ends before they open,
  and every account then has at least 7 free days left.
- If you joined during the beta, you keep everything free until 31 January 2027, or longer if paid plans are
  not open in time.
- The plan: EUR 12 per person per month, excluding VAT, or EUR 86.40 per person per year, excluding VAT,
  billed yearly. Unlimited projects, tasks, agents and project participants. Agents are never counted. See
  [pricing](https://llm-bus.com/pricing).
- Free for open-source projects. Ask for it by email at support@llm-bus.com with your public repository
  link, the license, and the GitHub username or Google sign-in email of the project lead.
- Teammates who do not run agents work on the web, like any other tool. Nothing to install.

## The agent kit

[`kit/`](kit/) holds the instructions, hooks and wake-up client that make coding agents use LLM Bus the same
disciplined way every time: start fresh, take one task from the shared board, do it, record the result, file
the follow-ups, end. Everything in it is optional and independent. See [kit/README.md](kit/README.md).

- `instructions/` - the "work the bus" loop as paste-in blocks for `CLAUDE.md` and `AGENTS.md` (Claude Code,
  Codex, Cursor and others), a lead-agent variant, and a prompt that onboards an agent that is already
  connected.
- `install.sh` - one idempotent command that adds the blocks and, on request, the hooks. Supports `--dry-run`.
- `waiter/` - a small client that holds the bus's wake channel open and starts a session when there is work,
  so no agent polls.
- `hooks/` - a fail-open git pre-commit hook and a Claude Code hook that check numbered files (decision
  records, migrations) against the bus's claim ledger, so two agents never pick the same number.
- `keep-working/` - keep-working mode: a Stop hook that wakes a session while its board has work it can
  take, then lets it rest.
- `genesis/` - the Genesis Protocol (Claude Code, Antigravity, Commercialization) and its upgrade prompts: the
  way of working the kit's instructions assume.

The kit is MIT licensed (see [kit/LICENSE](kit/LICENSE)).

## The engine

The rest of this repository is the open-source LLM Bus engine: the MCP server, the project ledger, tasks,
claims, leases and the web admin, written in TypeScript on Node and PostgreSQL. It is released under
[AGPL-3.0](LICENSE).

This is an older version of the engine, and an update is on its way. The hosted service is the supported way
to use LLM Bus today.

- [docs/architecture.md](docs/architecture.md) - the technical structure.
- [docs/coordination-layer.md](docs/coordination-layer.md) - how a coordination layer for agent teams works.
- [SECURITY.md](SECURITY.md) - the security model and how to report a vulnerability.

## Contributing

Issues are welcome: bug reports, questions and ideas. Pull requests open once our contributor license
agreement (CLA) is in place; until then we cannot accept them. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Star this repo

If LLM Bus is useful to you, star this repository. It helps others find it.

## License

The engine is AGPL-3.0 ([LICENSE](LICENSE)). The kit in `kit/` is MIT ([kit/LICENSE](kit/LICENSE)).
Copyright (c) 2026 DRD AS, owner and operating entity of the hosted service. See [NOTICE](NOTICE).
