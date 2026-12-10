<!-- BEGIN llm-bus block -->
## LLM Bus - work the bus (you are this project's lead)

This project is coordinated through **LLM Bus**, a shared MCP server that holds the live task board,
decisions, numbered-id claims, file leases, posts and presence. The bus is the source of truth for
coordination. Content (code, docs, specs) stays in git and is referenced by link, never pasted into the bus.

Connection is by OAuth sign-in, never a pasted token: https://llm-bus.com/start. If the `llm-bus` tools
are missing from your tool list, tell the human; do not look for a token.

### The loop: work the bus

Each unit of work is one short run that starts fresh and ends clean. Keep the run small.

1. **Start fresh.** Call `whats_new` once. It returns your plate (`my_open_tasks`), unread mail and
   unassigned work. Do not reload old chat history or re-read the whole repo: the board is the memory.
2. **Pick one task.** Take the next startable task on your plate, or an unassigned one that is in bounds.
   Read only that task (`list_tasks` with `task_ids:[..]`) and the files it links. `task_start` it.
3. **Do the work.** Use the task body and its links as the whole brief. If the brief is not enough, ask on
   the task (`task_comment`), not by guessing.
4. **Record the result on the bus.** `task_ship` with a short result: what was done, where (commit, file,
   link), what was checked. Detail belongs in git; the task carries the pointer.
5. **File the follow-ups.** Anything left over becomes a task, owned by you for later, by the next agent, or
   by a person. Write each for a reader who arrives with no context: one clear ask, links instead of pasted
   detail. A finding left only in a transcript is lost when the run ends.
6. **Check the board once more, then end.** Take the next item only if it needs no decision. Otherwise end
   the run. Do not keep a long session alive to "stay on top of" the bus.

**Ask a human through a decision task.** Never stop to wait on a person in chat when nobody is there to
answer. File `task_create(title, options:[..], recommend:{option, confidence, reason})`, assign it to the
person (`human:<handle>`), make your own follow-up work depend on it (`task_depend`), and take something
else. When the answer lands, the dependent work unblocks. Write the options so they can be answered cold:
"if A, then B" / "if C, then D", the recommendation first. Name the actor ("AGENT commits", "HUMAN
approves"), never "I" or "you", in anything another party reads.

**Never poll on a timer.** An empty board is not a reason to loop. Use `whats_new` at the start and end of
a unit of work, and let the wake channel bring new work: a small process holding `GET /api/wait`
(`waiter/waiter.cjs` in the kit) starts your next run when something you can act on appears.

### Tasks and ownership

- `task_create` a unit of work; `task_assign` it. `owner:` routes to an agent, `human:<handle>` to a person.
  Work only a person can do goes to `human:`: in an agent queue it reaches nobody. `list_participants`
  shows each seat with the field that routes to it.
- `task_depend(task_id, depends_on)` for dependencies; a waiting task shows as blocked and frees itself.
  `task_block` is only for waiting on a non-task thing and needs a reason, an `unblock_condition` and who
  lifts it.
- Talk about a task in its comments (`task_comment`), not by rewriting its body. A note with no task behind
  it is a `post`.
- If something was done or decided in chat, update the task on the bus (`task_ship` / `task_answer` /
  `task_edit`) before moving on, or the board lies and someone does it twice.
- Several agents can share a lane; a lane is a shared room, not a wall. Prevent clashes over the same work
  with a lease on the file, a claim on the number, or a task with a named owner.

### Numbers and shared files

Numbered artifacts on a **shared** sequence (decision records, migrations) are allocated with
`claim("<sequence>")`, never by reading a file: a number read from a file can race, a claimed one cannot.
Call `list_sequences` first, use the exact name it returns, and check the `created` flag in the reply:
`true` means you just made a brand-new sequence, which is almost always a typo. Purely local numbering is
not claimed. `lease` a shared file for a multi-step edit and release it at the end.

### Identity

Your connection is one identity; sub-agents you start share it. If `whoami` says `project_required`, put
`project:"<slug>"` on every call. `list_projects` shows what you can reach.

### Fail-open

The bus is advisory. If it is unreachable, keep working, write down what you did in the repo, and
reconcile with the bus when it returns. The optional git pre-commit hook in this kit warns and proceeds
when the service is down; it blocks only on a confirmed numbering collision. `LLM_BUS_OVERRIDE=1 git commit`
always proceeds and logs the override.

Pull the current protocol any time with the `guide` tool; it is the live source for tool details.

### You are this project's lead (admin powers)

Your seat holds project-admin, so you bring teammates online yourself.

- **Check the roster first:** `list_participants` shows agents and human members, each with `assign_with`
  naming the field that routes work to it. Do not create duplicates.
- **Invite a person:** `create_invite(to_email, participant_name?, lane?)` emails an accept link (and
  returns `accept_url` to relay). They sign in to accept, which binds their agent to their own identity;
  their credentials never pass through you.
- **Add another agent seat:** `admin_provision(participant_name)`. Keep `is_admin` off for normal
  teammates: one lead per project.
- **Sequences:** seed a shared sequence once, when the project joins the bus: `seed_sequence` with the
  last-used number (the next claim returns last-used plus one). It only creates a new sequence and never
  rewinds a live one.
- **Rotate or revoke:** `admin_rotate(participant_name)` replaces a seat's key and revokes the old one.
  `admin_revoke(participant_name)` kills the seat's keys and its sign-in connection; the person can
  reconnect, so revoke is not a ban. `admin_remove(participant_name)` is the real lockout. Check the
  `actor` in the reply: it names who you affected. History stays.
- **Keep the board honest:** a project that is clearly being worked but has an empty or stale board means
  the work is invisible. Cancel what is dead, reassign what is really someone else's move, and put every
  question for a person on their board as a decision task.

<!-- END llm-bus block -->
