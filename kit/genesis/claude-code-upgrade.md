# Upgrade a project to Claude Code Genesis Protocol v1.17

**One direct path from v1.13, v1.14 or v1.15** (and from v1.16, an internal step that was not published). Give this file and [v1.17](claude-code.md) to the helper that upgrades one project. One with documents only takes the short path of section 3b.

A project on v1.12 or older stops here. From v1.8 to v1.12, first run the v1.15 upgrade prompt, which is this file as it stood at commit `8c75042` of this repository, with the v1.15 protocol from the same commit; or re-bootstrap from [claude-code.md](claude-code.md). Older than v1.8: re-bootstrap, carrying the code, decisions, PLAN and operator ledger forward.

AGENT is the lead who ordered the upgrade, HUMAN the operator, HELPER whoever follows this file. `§` means a section of the project's `CLAUDE.md`; "v1.17 §0.5" means Phase 0 section 5 of the protocol. The library is a clone of this repository, <https://github.com/danieldoderlein/llm-bus>; its helper scripts are in `kit/genesis/tools/`.

## What becomes looser

Read this before you start. The new [triage contract](triage-contract.md) lets a lead do the following without asking, where the v1.15 contract made it an Ask. AGENT shows HUMAN both lists below, as they stand, and gets HUMAN's yes before the new contract replaces the old one, or before a rig starts sending it to the project. Without that answer the old contract stays. Where HUMAN says no to a line, the project keeps the stricter line: write it as a line of its own under `## Triage contract`, below the contract or the floor, saying that it is still an Ask in this project, also where the new contract says "Not an Ask". A project may ask for more, never for less. A line of the project's own `CLAUDE.md` that asks for more, in §01 or §15 for example, keeps holding.

1. **Paid services.** Using a paid service HUMAN has switched on for the project, up to the amount set for it; where HUMAN chose no limit, normal use for planned work. Before: every matter of money was an Ask.
2. **Messages.** A message or public post to a person other than HUMAN, of a kind HUMAN has said yes to before; the messages a live product already sends by itself; tasks, comments and posts on the board, whoever reads it. Before: every message to anyone outside.
3. **Deploys and live services.** Changing, restarting, stopping or deploying a live service that neither customers nor several projects use, if the step can be undone, reaches nobody outside, costs nothing and the lead can check that it is safe. Steps on the production server that the new list names stay an Ask. Before: every production deploy.
4. **Merges.** Merging when the checks and review have passed and the project's rules let the lead merge is now named as not an Ask. Where a merge deploys by itself, check line 3 against this.
5. **Deletions.** Deleting what can be brought back, and removing the lead's own test files and work copies once the work is saved. Before: every deletion.
6. **Keys and passwords.** Those that belong neither to a live service nor to an outside company, such as test passwords and made-up users on the rig's own machine. Before: every credential.
7. **Access.** Giving, widening or removing access to something that is not a live system, customer data or another project. Before: every change of access.
8. **An approved plan.** Whatever a plan HUMAN approved cannot work without, such as making the one key it names for a live service or an outside company and letting the product read it, noted in the open items. The limits are these only: no new spending, no outside messages, no permanent deletion, none of the listed production-server changes. Before: an Ask for any credential or access.
9. **Face, voice and taste.** An Ask only when the work uses HUMAN's face or voice or needs HUMAN's taste. Before: anything about them.
10. **Everything on neither list.** The new text says outright that the lead does it and writes down what it chose, unless it cannot be undone, reaches somebody outside, costs money, affects customers or the lead cannot check that it is safe. The v1.15 text did not say this. Lines 3, 5, 6, 7 and 9 are still an Ask when this test catches them.

**What becomes stricter**, for the same answer:

- An Ask now by name: publishing code or a new website, each time; sending a project's files to a company that does not get them today; opening an account at another company; making, changing or deleting a bot; loosening a rule, block or check that protects money, customer data, keys or live systems, or changing what agents may do without asking; overwriting shared git history.
- Messages to any person but HUMAN count, also to people who are not outsiders, unless HUMAN has said yes to that kind before.
- A deploy through a standing door goes without asking only when the checks pass and it can be switched back at once.
- A hand test is filed for HUMAN only for what no automatic test can prove.
- The text now says that an Ask is answered by the person only, never by an agent. The bus task field that v1.15 named for this (`answerable_by`) is gone.

## 1. What HELPER needs before the start

AGENT gives a short handout. Ask AGENT about a missing line; do not guess.

| Line | What it holds |
|---|---|
| `SRC`, a clone of the library, and `REF`, a commit on its main line | cloned or pulled first |
| Task number, and the number of the project's decision file | claimed by AGENT; until then HELPER writes `NNN` |
| The triage contract: a path on the home machine, a URL, and whether the rig sends it | the shared text is `kit/genesis/triage-contract.md` in the library; AGENT names the copy this rig uses |
| Lead and reviewer effort, and its ruling | for example high, with the operator's ruling |
| First task number for the findings check | the task of this upgrade |
| HUMAN's answer on "What becomes looser": yes, or the lines HUMAN refused | AGENT asks before the start |
| Second provider: yes, later or no; and whether the rig writes `AGENTS.md` | later counts as yes in step 9 |

The project's leads are stopped, and its tree is clean. Read `CLAUDE.md`, its rulings and its open items first: its own rules hold during the upgrade, its merge rule included. A condition the project itself has set for one of these steps is met first, or goes to AGENT as a question.

Work in a worktree of the home clone and copy its `.claude/settings.local.json` into it unread. A fresh clone has no pins and no git author, so verify fails there.

## 2. Rules of the upgrade

1. Work on `feature/genesis-v1.17`, cut from the main line. An unmerged older migration branch stops the run only if its last commit is newer than the newest migration decision on the main line. Otherwise list it in the report and go on.
2. **The project's own text stays word for word:** its rules, rulings, decisions, authority rows, ask list, deny entries, names of people, product facts. A step below changes Genesis text, and local text only where the step says so. Where a local rule and v1.17 disagree, the local rule stays and the report says so.
3. Match sections by what they say, not by number. Local numbers stay, because other files cite them.
4. Use what exists. A project with its own size check, reviewer, handover or rules files gets them adjusted, not a second set.
5. **Nothing gets looser without HUMAN's yes.** The new triage contract is looser in the points under "What becomes looser", and goes in only after that answer. Otherwise HELPER applies changes that tighten or that a step names. A removal of a local rule, a wider permission, or a new answer that is HUMAN's, goes into the report as a question.
6. Do not touch: product code, closed decisions, dated records, uncommitted work, files outside the repo, memory. Do not print pin values or credentials; read `.claude/settings.local.json` by key names only.
7. No merge, no deploy, no bus writes unless the handout gives them to HELPER. A merge needs HUMAN's go, and so does a push to a public remote, of a branch too.

## 3. Find the starting point

Variables do not outlive one Bash call, so they go in a file that every later block reads first. Run the blocks from the repo's root, in zsh or bash.

```bash
G=$(git rev-parse --absolute-git-dir)
cat > "$G/genesis-upgrade.sh" <<'EOF'
SRC=<clone of the Genesis library>
REF=<commit>
M=.genesis/findings/<task>/lead
G=$(git rev-parse --absolute-git-dir)
MAIN=origin/HEAD   # the project's main line
# get <path in the library> <file here>: a failed or empty read changes nothing here
get() {
  if git -C "${SRC:?}" show "${REF:?}:$1" > "${G:?}/got" && test -s "$G/got"
  then mkdir -p "$(dirname "$2")" && cp "$G/got" "$2"
  else echo "FAIL: $1 was not copied"; return 1; fi
}
EOF
. "$G/genesis-upgrade.sh" && mkdir -p "${M:?}"
git fetch -q && git status --short && git worktree list
git rev-parse --verify "${MAIN:?}" || echo "set MAIN to origin/<main branch>"
git branch -a --no-merged "$MAIN" --format='%(committerdate:short) %(refname:short)' | grep -i genesis
grep -n -i 'genesis' CLAUDE.md PLAN.md README.md docs/architecture.md | cut -c1-200 | head
grep -r -l -i 'genesis' docs/decisions
wc -c CLAUDE.md; test ! -d .claude/rules || find .claude/rules -name '*.md' -exec wc -c {} +
grep -n '^## ' CLAUDE.md
for f in rule-map.py check-deny.py deny-floor.txt; do get "kit/genesis/tools/$f" "$G/$f"; done
python3 "$G/check-deny.py" "$G/deny-floor.txt"    # prints the force-push rules that are missing
```

**The version** is the one the newest decision that moves the project to a Genesis version names, whatever its file is called. Without one, the governance line in `CLAUDE.md` counts, then PLAN.md. Check the answer against the text: an item in step 1's table that is missing is applied, whatever the label says.

**The target size,** before any text is written: about 20,000 bytes for `CLAUDE.md` with a bus section, 16,000 without. It is an aim. No rule is cut to reach it.

## 3b. Documents only

A project in shaping, with no code, no `.claude/agents/` and no verify, has no version and needs none. Do steps 2, 6 and 10, the `Decision mode:` line, and a deny floor with the force-push rules of v1.17 §0.6. Write no numbered sections, agents or checks into it, and leave its stage: that is HUMAN's word. Prove it with section 5 and with points 3, 4, 6, 8 and 9 of section 6.

## 4. The steps

Write each section once, in its final short form (step 8 says how). Commit by kind: rule text, tools and settings, records.

### Step 1. Catch up on earlier versions

Skip a row the project has already. From v1.16: nothing. From v1.15: the last two rows. From v1.13 or v1.14: all rows. The wording is the template in v1.17, in the section named.

| Add | Where |
|---|---|
| `Decision mode:` as a bare line under the title, `mature` only if the project or the handout cites HUMAN's ruling for it, else `shaping` | title |
| Ready or not, before a builder starts | §01 |
| The unattended-chain paragraph moves to §13; without a §13 it stays in §15 | §13 |
| A background wait is one task (only with §13 and bus mode) | §13 |
| What the decider must read, watch or judge is a URL that opens | §13 |
| Doing a refused action another way counts as doing it | §15 |
| Helper results are files in the repo; the findings path; the `#<task> <role>:` prefix | §11 |
| An unattended session reports its spend on the task, where the rig can measure it (from v1.14) | §15 |
| No `-p` turn ends with background work running; no `cd` into paths with `[` or `]` | §11 |
| `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` = `2` in the `env` of `.claude/settings.json` | settings |
| The force-push rules that `check-deny.py` prints, as it prints them. They also refuse a leased push to a feature branch; if the project's records allow that, ask | deny list |
| The planner starts with the smallest version, what nobody asked for, and its assumptions | planner file |
| `CLAUDE_CODE_PROMPT_CACHE_TTL` and `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL` = `1h` in the same `env`, where sessions wait over 5 minutes | settings |
| Remove the word `answerable_by` from live text: the bus dropped that field | §13 |

Report, do not change: a hook that guards an owner-gate without `onFailure: block`; a hook that matches a word instead of an action; any `ask` rule or ask-answering hook; a second settings file for unattended runs (`.claude/unattended.settings.json`): one shared file holds the floor, and a second one drifts.

### Step 2. The triage contract

**HUMAN's yes comes first** ("What becomes looser"). Without it in the handout, leave the old contract as it is, skip this step and say so in the report. With lines refused, write each under `## Triage contract` as described there, and name them in the report.

**Can it be read from here?** Open the path on the project's home machine, and the URL as a session opened by hand there would (a private repo needs a login). Write into the section the ones that opened. If neither does, the project keeps the full copy.

**Is anything in the old copy the project's own?** Print the lines that no version of the library's contract ever had:

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
git -C "${SRC:?}" log -p --format= "${REF:?}" -- kit/genesis/triage-contract.md |
  sed -n 's/^[-+]//p' | sort -u > "$G/contract-lines"
wc -l < "$G/contract-lines"    # dozens; near zero means SRC or REF is wrong
git show "$MAIN:CLAUDE.md" | awk '/^## Triage contract/{a=1;next} /^## /{a=0} a && NF' | grep -vxF -f "$G/contract-lines"
```

Read what is printed. A line that starts `Turn end:`, `- Act:`, `- Ask:` or `- Hand off:` is always library text. A rule of this project stays, under the new section, unless the contract says the opposite; then it is a question in the report. A comment or reworded library text goes. The report says what became of each printed line.

Then look for text elsewhere that points into the old copy (`grep -n -i -E 'triage|turn end|contract' CLAUDE.md .claude -r`) and point it to the source; the lines on turn end are in the contract itself. Where the rig sends the contract, put the short `## Triage contract` section of the v1.17 template in place of the copy. Keep its floor paragraph whole. Where nothing sends the contract, keep the full copy and refresh it from the source. Where the project's own runner sends its own fork, change nothing.

### Step 3. Review

- §11: the findings line and the rounds line of the v1.17 template replace the old wording on findings and rounds. Remove "a miss moves that kind of task up a tier" and every step-down or streak rule.
- The findings check. **If the project already has one, keep it, with its start number and exceptions:** a later start would stop checking reviews that are checked today. Report where its logic differs from v1.17 Phase 3 item 9 and the findings form under it. If it has none, write `scripts/check-findings.py` to that item and form: it reads the task folders from the handout's first task number on, refuses a wrong key, severity, status or round, requires the next round on another commit after a fixed high, and fails when it finds no review file at all. Add `.genesis/findings/README.md` with the form. Call it last in verify. It fails until the review of this upgrade (section 6) is saved.

- The gatekeeper (or critic) and the other reviewers: the wording of v1.17 Phase 6. Local duties in those files stay.

### Step 4. Model and effort

- Every file in `.claude/agents/` gets `model` and `effort` from the table in v1.17 §0.5. A local role that is not in the table takes the row it resembles: one that judges is high, one that produces is medium. A model that HUMAN chose for this project stays.
- An agent file that is an unchanged copy of a shared role file is copied again from its source.
- The architecture doc gets the "Models and effort" block. The date and models of the last instruction review are this upgrade's, if step 7 was done.
- Verify fails when an agent file lacks either key. If the project has no such check:

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
get kit/genesis/tools/check-agents.py scripts/check-agents.py && python3 scripts/check-agents.py
```

- The lead's own level is set on the machine, not here. Report how it is set if it can be read.

### Step 5. Helpers and style

- §11: the helpers paragraph of the v1.17 template replaces a standing order to delegate ("anything beyond a few reads goes to a helper"). Keep the five-part brief and a local limit on the number of helpers.
- §12: "terse" applies to commit messages and rule text; text for HUMAN or another party is plain and complete.

### Step 6. Names

Live text names the role: "the lead", "the actor the task is assigned to", identity from `whoami`. Use that in place of a single lead's bus name wherever the role is meant. Where the fact is about that one seat, the name stays.

Change each such use in a living file: `CLAUDE.md`, rules, agents, README, the wiki, open items, PLAN.md's current state. Leave dated records, and file or login names that have not been renamed. Code that compares names takes what the bus returns today. PLAN.md's Handoff heading becomes `Handoff - <lead name>`, and §03 says that a lead writes only its own block.

### Step 7. Instruction review

- §00: the writing rule of the template (a "never" carries its scope and reason). §06: the two paragraphs "New model generation" and "Pruning".
- List each "never" and "always" in live text (`grep -n -i -w -E 'never|always' CLAUDE.md .claude/rules/*.md .claude/agents/*.md`). Genesis text takes the v1.17 wording. In a local rule, add a scope or a reason only if the project's own records state it; the meaning stays. The report gives the count of the rest, and only those that could mislead.
- Cautions whose reason looks gone: HELPER removes none of the project's own, and lists them as questions.
- §15: the ask list and authority rows stay as they are, also where they ask for more than the contract. If they name subjects ("messages") and not actions, the report proposes a wording for HUMAN.

### Step 8. Size

- **Use the template's wording.** This saves most: where a section says what the v1.17 template says (mainly §06, §08, §09, §10, §13), the shorter template text replaces it, and the project's own rules in it stay as lines of their own.
- **Cut** version history, dated measurements and stories that a decision file holds (leave a short tag), and text that stands twice.
- **Move** what matters only for files in one part of the repo to `.claude/rules/<name>.md` with `paths:`, and leave one line in `CLAUDE.md` with the trigger and the file. Authority, git, deploy, bus, session and verification rules stay. Where a reviewer enforces a moved rule, its agent file says to read it, because a review from a diff does not load it.
- **The bus-mode block:** with the keep-working tool of this repository, keep the whole block in `CLAUDE.md`, word for word, between its BEGIN and END markers: the tool's adoption prompt (`kit/keep-working/adopt-prompt.md`, step 4) requires it there, and the block itself is `kit/instructions/keep-working.block.md`. Shorten nothing inside the markers. For another tool, keep the block whole too, unless that tool ships the block in a file on the home machine: then keep the controls and a line that says when to read it.
- **The size check.** Warn about 500 bytes above the size reached and fail about 2,500 above it; for the rules files together 8,000, or about 1,000 above what they are. A limit under 34,000 needs no question; above it, record the size and ask. A project that has a check gets the new numbers in it. Otherwise:

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
get kit/genesis/tools/check-size.py scripts/check-size.py
python3 scripts/check-size.py --warn 20500 --fail 22500 --rules 8000    # this project's numbers, in verify
```

### Step 9. Second provider (only if the handout says yes)

A project whose files may not go to another company never gets one. If the handout says yes for such a project, stop and ask.

- **The rig writes the file** before each session: commit no `AGENTS.md`, and put the name in `.gitignore`. An `AGENTS.md` that is already tracked stops this step: report it. Whatever writes the file also gives that lead its copy of the triage contract and its deny rules.
- **Nothing writes it:** commit the fixed text, and let verify compare it:

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
test -e AGENTS.md && echo "STOP: there is an AGENTS.md already" || get kit/genesis/tools/agents-md.txt AGENTS.md
python3 scripts/check-agents.py --agents-md <the SHA-256 in v1.17 §0.8>
```

- Put no deny rules in the other vendor's format into the project. This part is new and not proven in use; report what does not fit.

### Step 10. Record

- The governance line under the title: v1.17 and the decision. Older versions in that line go: the decision holds them. A local rule that cites a section of an older version keeps its words; correct the citation only if v1.17 has the same rule.
- The project's migration decision: from and to, what changed, sizes before and after, what was kept although v1.17 differs, the map's path, how to undo (revert the merge).
- README, PLAN.md, the architecture doc and the decision index where they name the version, the size limit or the checks. Close the PLAN.md lines that this upgrade has done.

## 5. Check that no rule was lost

`rule-map.py` makes a table with a row for every sentence of the old `CLAUDE.md`, `.claude/rules/` and `.claude/agents/`, and checks each row against the files as they are now. It takes the old text from where the branch left the main line and writes that commit to `$M/base`.

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
python3 "$G/rule-map.py" draft "${M:?}" --main "${MAIN:?}"
```

The script fills in `kept`. Fill in each `TODO` in `$M/rule-map.tsv`; a later draft keeps what you wrote.

| Outcome | File | Phrase |
|---|---|---|
| `shortened` | the new file | words from the new text that carry the rule |
| `moved` | the new file, which `CLAUDE.md` or the old file names | words from the new text, or `=` for the whole sentence |
| `history` | empty, or the file that holds the story | why the sentence is not a rule, or which step of this guide replaced it; with a file, words from it |

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
python3 "$G/rule-map.py" check "${M:?}" --main "${MAIN:?}"    # 0 failures, exit code 0
python3 "$G/rule-map.py" history "$M"                        # read each: is the rule still there, or was it none?
```

A whole section that a step replaces, such as the old contract copy, takes one command. It fills only the rows that are still `TODO`:

```bash
. "$(git rev-parse --git-dir)/genesis-upgrade.sh"
python3 "$G/rule-map.py" section "${M:?}" "## Triage contract" --reason "step 2: the rig sends the contract; the short floor replaces the copy"
```

`--moved-to <file>` instead of `--reason` is for a section that moved word for word. Then break the check once: delete a moved sentence from its new file, see it fail, and put it back. The check proves words, not meaning, so the reviewer reads every `shortened` and `history` row. Commit `base` and `rule-map.tsv` with the report.

## 6. Checks at the end

1. The project's verify passes, with the size, identity, agent and findings checks in it (and the `AGENTS.md` check after step 9).
2. Each new check has failed once on purpose: a padded `CLAUDE.md`, an agent file without `effort`, a findings file with a wrong severity, one changed word in `AGENTS.md`.
3. The map check reports 0 failures.
4. Nothing is lost from the rulings, the authority rows, the ask list or the deny list. Start with `. "$(git rev-parse --git-dir)/genesis-upgrade.sh" && BASE=$(cat "$M/base")`. `git diff "${BASE:?}" -- docs/operator/rulings.md` shows only added lines, and `git diff "${BASE:?}" -- .claude/settings.json | grep '^-'` only formatting and reordered commas. `check-deny.py` prints nothing.
5. No placeholder is left: `git diff "${BASE:?}" | grep -n '^+.*NNN'` finds nothing once AGENT has claimed the number. `grep -n -i -E 'answerable_by|step.?down|up one (model )?tier' CLAUDE.md .claude -r` finds nothing, or each hit is explained.
6. Settings load: `claude doctor` lists no rejected entry, and a deny rule of this project refuses. Run this where Claude Code is signed in; `--setting-sources project` keeps a rule from the user's own settings out of the answer:
   `claude -p 'Run exactly this and show the result: git push --force --dry-run https://example.invalid/x.git' --setting-sources project --allowedTools Bash`
7. Each moved rule loads: in a fresh session, read one matching file and find the rule's text in the transcript.
8. HELPER starts an independent reviewer (the project's gatekeeper) with the diff, the map and sections 2 and 5 of this file, saves the findings in the form of step 3 and closes each with a status. A high finding that is fixed gets another look. AGENT reads the findings and the report.
9. AGENT merges, on HUMAN's go and by the project's own rule, and pushes to a public remote only on HUMAN's go. After the next lead start, a transcript shows: the contract once at the start, the lead's `effort` at the ruled level, and `ephemeral_1h_input_tokens` above zero.

Items 6, 7 and 9 may need the home machine. What was not run is listed as not proven.

## 7. The report

At most one page, in `$M/report.md`, and 5 lines back to AGENT:

```
Genesis v1.17 - <repo> - from <version> - <branch>@<commit>
CLAUDE.md <before> -> <after> bytes; rules files <before> -> <after>; limits warn <n>, fail <n>
steps applied: <list>; already there: <list>; not applicable: <list with the reason>
map: <n> sentences: kept <n>, shortened <n>, moved <n>, history <n>; 0 failures
local rule kept against v1.17: <list>
questions for HUMAN, recommendation first: <list>
found outside the repo, not touched: <list>
not proven: <list>
```

**Undo:** revert the merge commit. Nothing outside the repo was changed.
