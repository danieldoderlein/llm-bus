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
    "--host": "host", "--status-file": "statusFile" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--once") opts.once = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (flags[a] && i + 1 < argv.length) opts[flags[a]] = argv[++i];
    else throw new Error(`unknown or incomplete argument: ${a}`);
  }
  opts.url = opts.url || process.env.LLM_BUS_URL;
  const t = Number(opts.timeout);
  opts.timeout = Number.isFinite(t) && t >= 1 ? Math.min(Math.trunc(t), MAX_TIMEOUT) : 60;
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

/** Runs --exec for one line; resolves with the signal that killed it, or null. Never rejects. */
function runExec(cmd, line, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { shell: true, stdio: ["pipe", "inherit", "inherit"], env: { ...env, LLM_BUS_EVENT: line } });
    child.on("error", (e) => {
      log(`exec failed to start: ${e.message}`);
      resolve(null);
    });
    child.on("exit", (code, signal) => {
      if (code !== 0) log(`exec ${signal ? `killed by ${signal}` : `exited ${code}`} for ${line}`);
      resolve(signal);
    });
    child.stdin.on("error", () => {}); // a command that never reads stdin must not crash the waiter
    child.stdin.end(line + "\n");
  });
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

    const lines =
      cursor === null
        ? [{ type: "start", cursor: body.cursor }]
        : [
            ...(Array.isArray(body.changed) ? body.changed : []).map((t) => ({ type: "task", ...t })),
            ...(Array.isArray(body.posts) ? body.posts : []).map((p) => ({ type: "post", ...p })),
            // A comment that wakes this seat; a pointer only, read it with list_tasks(task_ids).
            ...(Array.isArray(body.comment_pointers) ? body.comment_pointers : []).map((c) => ({ type: "comment", ...c })),
          ];
    try {
      for (const obj of lines) {
        // A signal mid-reply stops here WITHOUT saving the cursor, so the whole reply comes again next time.
        if (stopping) process.exit(0);
        const line = JSON.stringify(obj);
        await writeLine(line);
        if (opts.exec && STOP_SIGNALS.has(await runExec(opts.exec, line, execEnv))) stopping = true;
      }
    } catch (e) {
      log(`stdout closed (${e.code || e.message}); stopping without saving the cursor`);
      process.exit(1);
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
