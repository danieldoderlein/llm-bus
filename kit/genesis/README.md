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
`genesis-protocol` repository, which now points to this folder.

## The protocols

| Protocol | For | Current | Upgrade prompt |
|----------|-----|---------|----------------|
| [claude-code.md](claude-code.md) | Claude Code (Anthropic) projects | v1.17 | [claude-code-upgrade.md](claude-code-upgrade.md) |
| [antigravity.md](antigravity.md) | Antigravity (Google) projects | v4.5 | none |
| [commercialization.md](commercialization.md) | Marketing and commercialization work, on the same substrate | v0.9 | [commercialization-upgrade.md](commercialization-upgrade.md) |

Also here: [triage-contract.md](triage-contract.md), the block a lead agent carries under `## Triage contract`
in its `CLAUDE.md` when nothing else sends it at session start (claude-code v1.17, Phase 4),
the helper scripts the protocol and its upgrade prompt name, in [tools/](tools/), and the tool that keeps a session working its
board, in [../keep-working/](../keep-working/README.md).

## Quick start

Bootstrapping a new project: open the protocol that matches your agent, copy its full contents, paste it as
the first message of a fresh session, and answer the discovery interview. The agent scaffolds a compliant,
drift-resistant environment for you.

## Upgrading an existing project

Already running a project bootstrapped on an earlier version? The upgrade prompts bring a live workspace
forward in place - code, decisions and local rules survive:

- [claude-code-upgrade.md](claude-code-upgrade.md) - for workspaces on v1.13, v1.14 or v1.15, straight to v1.17. A
  workspace on v1.8 to v1.12 first runs the v1.15 upgrade prompt from this repository's history (commit
  `8c75042`) or is re-bootstrapped from [claude-code.md](claude-code.md); an older one is re-bootstrapped, carrying
  its code, decisions, PLAN and operator ledger forward.
- [commercialization-upgrade.md](commercialization-upgrade.md) - entry paths from v0.4 through v0.8.

## What Claude Code v1.17 changes

Since v1.15, the previous public version (v1.16 was not published separately):

- **Less text, measured in bytes.** The instruction file has a byte budget, and rules for one part of the repo
  move to path-scoped rules files, with a script that checks that every old rule has a row (kept, shortened,
  moved or dropped with the reason); whether the meaning survived is for the reviewer.
- **A fixed model and effort level per role,** and a re-read of all instruction text at a new model generation.
- **One checked form for review findings,** with rules for when another round runs.
- **An ask list that names exact actions,** and says what needs no asking. The triage contract is sent at
  session start; `CLAUDE.md` keeps a short floor.
- **Helpers where they pay off,** and cautions removed when their reason is gone.
- **A one-hour prompt cache** for sessions that wait.
- **Optionally, leads from two providers,** one at a time. Designed, not yet proven in use.

### What becomes looser

In places the new triage contract lets an agent do without asking what v1.15 made an Ask. The upgrade needs your
yes first, and any line you refuse stays strict in your project. In short: normal use of a paid service you
switched on; messages of a kind you said yes to before, a live product's own messages and board posts; deploys of
live services that neither customers nor several projects use; merges that passed checks and review; deletions that
can be undone; test keys, and access to things that are not live systems, customer data or another project; what an
approved plan cannot work without; face, voice and taste only where they are used or needed; and anything on neither
list that is safe to do. The full list, with what becomes stricter, is in
[claude-code-upgrade.md](claude-code-upgrade.md).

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
