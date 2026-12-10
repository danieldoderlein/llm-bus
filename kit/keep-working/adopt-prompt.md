# Adopting keep-working mode in a repo that already has permission rules

`install.sh --keep-working` is enough for a repo with no permission rules of its own. If the repo already
has `ask` rules or hooks that ask for approval, paste the prompt below into a session opened in that repo.
It makes the repo safe for an unattended run and leaves keep-working mode off. Read the diff before you
commit it: what to deny, and what to delete, is your call.

## The prompt

> Make THIS repo ready for keep-working mode. Change nothing outside this repo, and never add or change a
> permission mode (`defaultMode`) in any settings file: the mode is the operator's choice at launch.
>
> 1. Run `node .llm-bus/kit/keep-working/toggle.cjs preflight`. Keep the output. If it prints
>    `repo:` naming a directory other than this repo, stop and report.
> 2. In `.claude/settings.json` and `.claude/settings.local.json`, empty the `ask` list. For each rule:
>    if it must never run unattended (money, production, credentials, destructive actions, admin tools),
>    move it to `deny` with the same pattern; if it is routine work, delete it; if unsure, move it to
>    `deny` and list it in the report. Keep every existing `deny` entry.
> 3. Read every PreToolUse hook and the script it runs. Where a script can answer
>    `"permissionDecision": "ask"` for an action the agent starts while working, make it answer `"deny"`
>    when the `permission_mode` in its stdin JSON is `bypassPermissions` or `dontAsk`, with a reason that
>    says to file a task and take the next item. Leave `ask` for actions the operator starts by speaking.
> 4. Make sure `CLAUDE.md` (or `AGENTS.md`) contains the keep-working block from
>    `instructions/keep-working.block.md`, verbatim, between its BEGIN and END markers, and that
>    `.gitignore` lists `.claude/keep-working.on`.
> 5. Re-run the preflight, then `node .llm-bus/kit/keep-working/toggle.cjs off` and keep the output.
> 6. Report: preflight before and after; ask rules found and where each went (deny, deleted, to confirm);
>    hooks changed; files touched.

## The field report

After a run, paste this into the same session to get a fixed-format account of what happened:

> Keep-working field report. From this session's own history, answer in exactly this format. Facts only;
> write "unknown" wherever the history cannot tell.
>
> ```
> permission mode: bypass, or not reported (no wake carried a POSTURE WARNING) | <the mode a warning named> | unknown
> "keep-working mode on": <time>, limit <n>; "keep-working mode off": <time> | not said
> wakes by the Stop hook: <count of messages containing "Keep-working mode is on, and your board">
> tasks: shipped <ids>; filed <ids>; reassigned <ids>
> prompts or refusals met: <each: tool, command or path, the rule or hook that answered> | none
> the last stop: nothing left to take | wake limit | a turn ended on a spent reading | error | unknown
> compacted during the run: yes | no; kept going after: yes | no | n/a
> anything that looked like the loop ignoring the board: <describe> | none
> ```
