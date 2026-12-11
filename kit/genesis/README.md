# Genesis Protocol

Open protocols that turn a blank repo into a disciplined, drift-resistant project for AI coding agents. A
Genesis Protocol is a prompt you give an agent before any code exists: it acts as a solutions architect and
walks a structured setup - a discovery interview, scaffolding, the four core documents that hold the project
together, behavioral rules, and the review and verification loop that keeps a long-running project from
drifting.

The jump to working at 10x is not a bigger model. It is a way of working. These are the protocols we use to
build our own software, opened up so you can use them too. The way of working runs on [LLM Bus](https://llm-bus.com),
which is why they live in this repository.

This folder is the single public home of the Genesis Protocol. It moved here from the separate
`genesis-protocol` repository, which now points to this folder and is archived.

## The protocols

| Protocol | For | Current | Upgrade prompt |
|----------|-----|---------|----------------|
| [claude-code.md](claude-code.md) | Claude Code (Anthropic) projects | v1.15 | [claude-code-upgrade.md](claude-code-upgrade.md) |
| [antigravity.md](antigravity.md) | Antigravity (Google) projects | v4.5 | none |
| [commercialization.md](commercialization.md) | Marketing and commercialization work, on the same substrate | v0.9 | [commercialization-upgrade.md](commercialization-upgrade.md) |

Also here: [triage-contract.md](triage-contract.md), the block a lead agent carries under `## Triage contract`
in its `CLAUDE.md` (claude-code v1.15 requires it, verbatim), and the tool that keeps a session working its
board, in [../keep-working/](../keep-working/README.md).

## Quick start

Bootstrapping a new project: open the protocol that matches your agent, copy its full contents, paste it as
the first message of a fresh session, and answer the discovery interview. The agent scaffolds a compliant,
drift-resistant environment for you.

## Upgrading an existing project

Already running a project bootstrapped on an earlier version? The upgrade prompts bring a live workspace
forward in place - code, decisions and local rules survive:

- [claude-code-upgrade.md](claude-code-upgrade.md) - for workspaces on v1.8 through v1.14, straight to v1.15. A
  workspace on an older version is re-bootstrapped from [claude-code.md](claude-code.md), carrying its code,
  decisions, PLAN and operator ledger forward.
- [commercialization-upgrade.md](commercialization-upgrade.md) - entry paths from v0.4 through v0.8.

## What Claude Code v1.15 carries

Field use on our own projects, folded in since v1.13:

- **Spec gates that work headless.** A comprehension check, a readiness go/no-go before a builder starts, a
  zoom-out in the planner's brief, and an optional spec lens.
- **The lead and its helpers.** One lead session per project runs the reviews and checks every helper's
  "done"; helpers get a five-part brief and return a file plus five lines; a helper's result lives in the repo,
  never only in `/tmp`; model choice is made by kind of work and named by tier, never by version.
- **A triage contract.** On every wake the lead picks Act, Ask or Hand off and writes why on the task; a
  per-project `Decision mode` (shaping or mature) sets how much it asks; a full-scope rule stops it
  recommending waiting or a smaller version without a stated reason.
- **A background wait is a task.** A session that waits on a long run files one task for the wait, so the board
  shows what it waits on and the Stop hook does not wake it again and again.
- **Force-push denies that match the flag anywhere**, short-option clusters and `--mirror` included.
- **An unattended posture that does not freeze.** Bypass chosen at launch plus a mandatory deny floor, and no
  `ask` rules anywhere in the merged settings of a session that runs unattended.
- **Machines and identity.** Every project names one home machine and settles its identities up front.

## Names

The protocols say "bus mode". The tool that implements it is published here as
[keep-working](../keep-working/README.md) ("keep-working mode"); the commands and the marker file carry that
name. Read "bus mode" in a protocol as that tool.

## Correction: commercialization v0.9 and ask rules

`commercialization.md` (v0.9) says, in section 13's permission split, to put identity-class bus admin tools
(provisioning, revocation, rotation, invites, sequence seeding) "on ask, never deny", because an ask "never
fires unattended". That is wrong. Measured on Claude Code: an `ask` rule blocks in every permission mode,
`bypassPermissions` included, so an unattended session that reaches one stops and waits for an answer nobody
gives.

The correct rule:

- A session that runs unattended carries zero `ask` rules across its merged settings (managed, user, project
  and local).
- Put identity-class tools on `deny`. A deny binds in every mode and protects without asking; the operator
  lifts it deliberately, in an attended session, when the action is wanted.
- Attended sessions may keep `ask` rules where a person is present to answer them.

`claude-code.md` carries this rule in its text. For commercialization v0.9, apply it when you bootstrap or
upgrade a project.

## License

MIT, as the rest of the kit (see [../LICENSE](../LICENSE)).
