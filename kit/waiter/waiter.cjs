#!/usr/bin/env node
// LLM Bus reference waiter. Dependency-free; Node 18+ (global fetch).
//
// Holds GET /api/wait?since=<cursor> in a loop and prints ONE JSON line per change on stdout:
//   {"type":"start","cursor":N}                       first run: the board is the truth, read it once
//   {"type":"task","project":..,"task_id":..,"lane":..,"status":..,"assignee":..,"assignee_kind":..,"left":..,"actor":..,"account":..,"created_by":..,"created_by_account":..}
//     (+ "unblock":true when listed because an open block names a requested assignee as its lifter)
//   {"type":"post","project":..,"post_id":..,"to_actor":..,"to_lane":..,"ref":..}
//   {"type":"comment","project":..,"task_id":..,"comment_id":..,"actor":..,"account":..,"to":[..]}  
// Pointers only, never content: whatever consumes a line reads the task or post from the board. Within one
// reply, task lines come before post lines (the server orders them by event id; a pointer does not need it).
//
// The cursor is saved to --state only after every line of a reply has been flushed to stdout and --exec has
// run for each, so a crash replays at most one reply: delivery is at-least-once, and a consumer must
// tolerate a repeated id. A restart resumes from the saved cursor and gets everything it missed.
//
// Usage:
//   LLM_BUS_TOKEN=<bearer> node waiter.cjs --url https://mcp.llm-bus.com [--projects a,b] [--lanes x,y]
//       [--assignees h/agent,h/lead] [--state ./.llm-bus-waiter.cursor] [--timeout 60] [--exec "<cmd>"] [--once]
//       [--host <machine> [--status-file <path>]]
//       [--skip-own] [--batch] [--lock <path>] [--max-runs <N> [--per <seconds>]]    (all off by default)
// --host marks this machine alive on the board: red once silent for twice the wait window, so
// keep --exec short (start sessions detached) - no heartbeat goes out while it runs. --status-file's first
// line, if the file exists, is sent as the host's status each call (e.g. "2 runs").
// The token comes from the environment only (LLM_BUS_TOKEN, or --token-env NAME): argv is visible to every
// user on the machine, and the token is removed from the environment --exec commands run with. --exec runs
// <cmd> through the shell once per line, ONE AT A TIME (the loop waits for it), with the line on stdin and in
// LLM_BUS_EVENT; a failing command is logged and the waiter moves on, but one KILLED by SIGINT, SIGTERM or
// SIGHUP is read as a stop: the waiter exits 0 without saving the cursor, so that line comes again. --timeout is capped at 280s, under
// Node fetch's own 300s limit for a reply to start.
//
// Four opt-in modes for a waiter that starts agent sessions; without them nothing above changes:
//   --skip-own      drop task and comment rows whose `actor` is this token's own actor (the reply names it), so an
//                   agent's own writes never wake it. Posts have no author and stay. Caveat: a row names only the
//                   LAST writer, so a human edit the agent overwrote in the same window is hidden - the agent
//                   touched that task, so it reads the task anyway. A reply left with nothing still saves its cursor.
//   --batch         run --exec ONCE per reply, not once per line: stdin gets every kept line (JSONL),
//                   LLM_BUS_EVENTS=<count>, LLM_BUS_EVENT=<first line>. The first run's start line is one reply.
//   --lock <path>   before an exec, take <path> (O_EXCL, {"pid","by":"waiter","at"}). If another live pid holds it
//                   (an interactive session, see kit/waiter/session-lock.cjs) DEFER: no exec, no lines printed, the
//                   cursor is NOT saved, sleep min(--timeout, 60)s, poll again - what piled up merges into the next
//                   batch. A lock whose pid is dead is taken over. The exec gets LLM_BUS_LOCK_HELD=<abs path>.
//   --max-runs N --per S   at most N exec starts (one per reply) in any S seconds (default 3600), counted in
//                   <state>.runs. At the cap, defer exactly as for the lock and log when the next run is allowed.
// --batch, --lock and --max-runs need --exec. Deferral always sleeps at least 1s.
//
// Exit codes: 0 --once done, SIGINT/SIGTERM, or an --exec killed by a stop signal; 2 the token was refused (401); 3 the account is suspended
// (402); 4 the parameters were refused (400), including a cursor ahead of the ledger (wrong server for
// this state file: delete it to start from head); 5 any other 4xx (wrong URL, a retired host); 1 anything
// else fatal. A 5xx, a 429, a network error or a malformed reply is never fatal and never "nothing new":
// it means the channel is not answering properly, so the waiter backs off (1s doubling to 60s) and retries.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_TIMEOUT = 280;

function parseArgs(argv) {
  const opts = { timeout: 60, state: ".llm-bus-waiter.cursor", tokenEnv: "LLM_BUS_TOKEN", once: false };
  const flags = { "--url": "url", "--projects": "projects", "--lanes": "lanes", "--assignees": "assignees",
    "--state": "state", "--timeout": "timeout", "--exec": "exec", "--token-env": "tokenEnv",
    "--host": "host", "--status-file": "statusFile", "--lock": "lock", "--max-runs": "maxRuns", "--per": "per" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--once") opts.once = true;
    else if (a === "--skip-own") opts.skipOwn = true;
    else if (a === "--batch") opts.batch = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (flags[a] && i + 1 < argv.length) opts[flags[a]] = argv[++i];
    else throw new Error(`unknown or incomplete argument: ${a}`);
  }
  opts.url = opts.url || process.env.LLM_BUS_URL;
  const t = Number(opts.timeout);
  opts.timeout = Number.isFinite(t) && t >= 1 ? Math.min(Math.trunc(t), MAX_TIMEOUT) : 60;
  if (opts.maxRuns !== undefined) {
    const n = Number(opts.maxRuns);
    if (!Number.isInteger(n) || n < 1) throw new Error("--max-runs needs a whole number of at least 1");
    opts.maxRuns = n;
  }
  const per = Number(opts.per ?? 3600);
  if (!Number.isFinite(per) || per < 1) throw new Error("--per needs a number of seconds of at least 1");
  opts.per = Math.trunc(per);
  if (opts.per !== 3600 && opts.maxRuns === undefined) throw new Error("--per needs --max-runs");
  if (!opts.help && !opts.exec) {
    for (const [k, f] of [["batch", "--batch"], ["lock", "--lock"], ["maxRuns", "--max-runs"]]) {
      if (opts[k] !== undefined && opts[k] !== false) throw new Error(`${f} needs --exec`);
    }
  }
  return opts;
}

const log = (msg) => process.stderr.write(`[waiter] ${msg}\n`);

function readCursor(file) {
  try {
    const raw = fs.readFileSync(file, "utf8").trim();
    return /^\d+$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeCursor(file, cursor) {
  // Write-then-rename, so a crash mid-write never leaves a torn cursor.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${cursor}\n`);
  fs.renameSync(tmp, file);
}

/** Resolves once the line has been handed to the OS (the write callback), so a saved cursor never runs
 *  ahead of output still sitting in Node's buffer. Rejects when the reader has gone away (EPIPE). */
function writeLine(line) {
  return new Promise((resolve, reject) => {
    process.stdout.write(line + "\n", (err) => (err ? reject(err) : resolve()));
  });
}

// A stop (systemd, Ctrl-C) signals the whole process group, so the --exec child dies of it too - and its exit
// can reach this process BEFORE the stop's own signal handler runs. An exec killed by one of these is therefore
// read as the stop itself, so the cursor is never saved past a line whose work was cut off.
const STOP_SIGNALS = new Set(["SIGINT", "SIGTERM", "SIGHUP"]);

/** Runs --exec once; `input` goes on stdin (one line, or every line of a reply under --batch) and `env` already
 *  carries LLM_BUS_EVENT. Resolves with the signal that killed it, or null. Never rejects. */
function runExec(cmd, input, env, what) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { shell: true, stdio: ["pipe", "inherit", "inherit"], env });
    child.on("error", (e) => {
      log(`exec failed to start: ${e.message}`);
      resolve(null);
    });
    child.on("exit", (code, signal) => {
      if (code !== 0) log(`exec ${signal ? `killed by ${signal}` : `exited ${code}`} for ${what}`);
      resolve(signal);
    });
    child.stdin.on("error", () => {}); // a command that never reads stdin must not crash the waiter
    child.stdin.end(input + "\n");
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM"; // alive, but not ours
  }
}

/** Takes the lock file with O_EXCL. Returns null when taken, else the live holder ({pid, by, ...}). A holder whose
 *  pid is dead is removed and the take retried once; a half-written file younger than 5s counts as held (its writer
 *  is between open and write). */
function takeLock(file) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, by: "waiter", at: new Date().toISOString() }) + "\n");
      fs.closeSync(fd);
      return null;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    let holder = null;
    try {
      holder = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      /* torn or unreadable */
    }
    const pid = holder && Number(holder.pid);
    if (Number.isInteger(pid) && pid > 0) {
      if (pidAlive(pid)) return holder;
    } else {
      let young = false;
      try {
        young = Date.now() - fs.statSync(file).mtimeMs < 5000;
      } catch {
        /* gone already: retry */
      }
      if (young) return { pid: 0, by: "unknown" };
    }
    try {
      fs.unlinkSync(file);
    } catch {
      /* someone else removed it */
    }
  }
  return { pid: 0, by: "unknown" };
}

/** Removes the lock only if it still holds this process's pid. */
function dropLock(file) {
  try {
    const holder = JSON.parse(fs.readFileSync(file, "utf8"));
    if (holder && holder.pid === process.pid) fs.unlinkSync(file);
  } catch {
    /* already gone, or not ours */
  }
}

/** Exec start times (epoch ms) still inside the window, from the runs file. Unreadable = none. */
function readRuns(file, now, perMs) {
  try {
    const arr = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(arr) ? arr.filter((t) => Number.isFinite(t) && now - t < perMs) : [];
  } catch {
    return [];
  }
}

function writeRuns(file, runs) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(runs) + "\n");
  fs.renameSync(tmp, file);
}

/** A 200 is only an answer if its cursor is a non-negative integer; anything else is a channel fault. */
function validReply(body) {
  return body !== null && typeof body === "object" && Number.isSafeInteger(body.cursor) && body.cursor >= 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.url) {
    const src = fs.readFileSync(__filename, "utf8").split("\n");
    process.stderr.write(src.slice(1, src.indexOf('"use strict";')).join("\n") + "\n");
    process.exit(opts.help ? 0 : 1);
  }
  const token = process.env[opts.tokenEnv];
  if (!token) {
    log(`no token: set ${opts.tokenEnv}`);
    process.exit(1);
  }
  const execEnv = { ...process.env };
  delete execEnv[opts.tokenEnv];
  const base = opts.url.replace(/\/+$/, "").replace(/\/mcp$/, "");
  const statePath = path.resolve(opts.state);
  const runsPath = `${statePath}.runs`;
  const lockPath = opts.lock ? path.resolve(opts.lock) : "";
  let heldLock = false;
  let deferred = "";
  let deferSecs = 1;
  let warnedOwn = false;
  // A stop must not leave this process's lock behind (a dead pid is also taken over, so this is tidiness).
  process.on("exit", () => {
    if (heldLock) dropLock(lockPath);
  });

  let stopping = false;
  let controller = new AbortController();
  let wakeSleep = () => {};
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      stopping = true;
      controller.abort();
      wakeSleep();
    });
  }
  const sleep = (ms) =>
    new Promise((r) => {
      const t = setTimeout(r, ms);
      wakeSleep = () => {
        clearTimeout(t);
        r();
      };
    });
  process.stdout.on("error", () => {}); // surfaced through writeLine's callback instead

  let cursor = readCursor(statePath);
  let backoff = 1000;
  let warned = "";
  const retry = async (why) => {
    log(`${why}; retrying in ${backoff / 1000}s`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 60000);
  };

  for (;;) {
    if (stopping) process.exit(0);
    controller = new AbortController();
    const qs = new URLSearchParams({ timeout: String(opts.timeout), since: cursor ?? "head" });
    for (const k of ["projects", "lanes", "assignees", "host"]) if (opts[k]) qs.set(k, opts[k]);
    if (opts.host && opts.statusFile) {
      try {
        // Control characters become spaces: the server refuses them with a 400, and a cosmetic field must
        // never be able to stop the wake loop.
        const line = fs.readFileSync(opts.statusFile, "utf8").split("\n")[0].replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120);
        if (line) qs.set("status", line);
      } catch {
        /* no file: no status this call */
      }
    }
    let res;
    let body = null;
    try {
      // redirect:"error": a redirect means the URL is wrong, and following it would hand the bearer token's
      // request to whatever answers there.
      res = await fetch(`${base}/api/wait?${qs}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
        redirect: "error",
      });
      try {
        body = await res.json();
      } catch {
        body = null; // a proxy's HTML error page, or a body cut off mid-read
      }
    } catch (e) {
      if (stopping) process.exit(0);
      const cause = (e && e.cause && e.cause.message) || "";
      if (/redirect/i.test(cause)) {
        log(`the server answered with a redirect (${cause}): check --url`);
        process.exit(5);
      }
      await retry(`network error (${e.message}${cause ? `: ${cause}` : ""})`);
      continue;
    }
    if (stopping) process.exit(0);
    if (res.status === 401) {
      log("token refused (401)");
      process.exit(2);
    }
    if (res.status === 402) {
      log("account suspended (402)");
      process.exit(3);
    }
    if (res.status === 400) {
      log(`parameters refused (400): ${(body && body.error) || "?"}`);
      process.exit(4);
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      log(`the server refused the request (${res.status}): check --url`);
      process.exit(5);
    }
    if (res.status !== 200 || !validReply(body)) {
      // 503 means the wake channel itself is down; a 200 without a cursor is not an answer either. Neither
      // is ever read as "nothing new".
      await retry(res.status === 200 ? "malformed reply (no cursor)" : `wake channel unavailable (${res.status})`);
      continue;
    }
    backoff = 1000;

    const warn = JSON.stringify([body.unseen_lanes || [], body.unresolved_assignees || []]);
    if (warn !== warned && warn !== "[[],[]]") log(`unseen lanes / unresolved assignees: ${warn}`);
    warned = warn;

    let lines =
      cursor === null
        ? [{ type: "start", cursor: body.cursor }]
        : [
            ...(Array.isArray(body.changed) ? body.changed : []).map((t) => ({ type: "task", ...t })),
            ...(Array.isArray(body.posts) ? body.posts : []).map((p) => ({ type: "post", ...p })),
            // A comment that wakes this seat; a pointer only, read it with list_tasks(task_ids).
            ...(Array.isArray(body.comment_pointers) ? body.comment_pointers : []).map((c) => ({ type: "comment", ...c })),
          ];
    if (opts.skipOwn) {
      if (typeof body.actor === "string" && body.actor) {
        const kept = lines.filter((o) => !((o.type === "task" || o.type === "comment") && o.actor === body.actor));
        if (kept.length !== lines.length) log(`--skip-own: dropped ${lines.length - kept.length} of ${lines.length} row(s) written by ${body.actor}`);
        lines = kept;
      } else if (!warnedOwn) {
        warnedOwn = true;
        log("--skip-own: the reply names no actor, so nothing is dropped");
      }
    }
    if (opts.exec && lines.length > 0) {
      // Defer (cap, then lock) BEFORE any line is printed or exec started and WITHOUT saving the cursor: the
      // server lists everything since the unsaved cursor again, so what piles up merges into the next batch.
      let why = "";
      if (opts.maxRuns !== undefined) {
        const now = Date.now();
        const runs = readRuns(runsPath, now, opts.per * 1000);
        if (runs.length >= opts.maxRuns) {
          const next = Math.min(...runs) + opts.per * 1000;
          why = `cap ${opts.maxRuns} per ${opts.per}s reached; next run allowed at ${new Date(next).toISOString()}`;
          deferSecs = Math.max(1, Math.min(Math.ceil((next - now) / 1000), opts.timeout, 60));
        }
      }
      if (!why && opts.lock) {
        const holder = takeLock(lockPath);
        if (holder) {
          why = `${opts.lock} is held by ${holder.by || "?"} pid ${holder.pid}`;
          deferSecs = Math.max(1, Math.min(opts.timeout, 60));
        } else {
          heldLock = true;
        }
      }
      if (why) {
        if (why !== deferred) log(`deferring ${lines.length} row(s): ${why}`);
        deferred = why;
        if (opts.once) process.exit(0);
        await sleep(deferSecs * 1000);
        continue;
      }
      deferred = "";
    }
    try {
      if (opts.exec && lines.length > 0 && opts.maxRuns !== undefined) {
        const now = Date.now();
        writeRuns(runsPath, [...readRuns(runsPath, now, opts.per * 1000), now]);
      }
      const env = opts.lock && heldLock ? { ...execEnv, LLM_BUS_LOCK_HELD: lockPath } : execEnv;
      if (opts.batch && opts.exec && lines.length > 0) {
        if (stopping) process.exit(0);
        const texts = lines.map((o) => JSON.stringify(o));
        for (const line of texts) await writeLine(line);
        const first = texts[0];
        if (STOP_SIGNALS.has(await runExec(opts.exec, texts.join("\n"), { ...env, LLM_BUS_EVENT: first, LLM_BUS_EVENTS: String(texts.length) }, `${texts.length} line(s)`))) stopping = true;
      } else {
        for (const obj of lines) {
          // A signal mid-reply stops here WITHOUT saving the cursor, so the whole reply comes again next time.
          if (stopping) process.exit(0);
          const line = JSON.stringify(obj);
          await writeLine(line);
          if (opts.exec && STOP_SIGNALS.has(await runExec(opts.exec, line, { ...env, LLM_BUS_EVENT: line }, line))) stopping = true;
        }
      }
    } catch (e) {
      log(`stdout closed (${e.code || e.message}); stopping without saving the cursor`);
      process.exit(1);
    } finally {
      if (heldLock) {
        dropLock(lockPath);
        heldLock = false;
      }
    }
    // A stop that arrived while the last line's --exec ran (systemd and Ctrl-C signal the whole group, so
    // the command dies too) must not save the cursor: that line's work did not finish.
    if (stopping) process.exit(0);
    cursor = String(body.cursor);
    writeCursor(statePath, cursor);
    if (opts.once && !body.truncated) process.exit(0);
  }
}

main().catch((e) => {
  log(e.message);
  process.exit(1);
});
