#!/usr/bin/env node
// LLM Bus session lock: a Claude Code SessionStart / SessionEnd hook that tells the waiter "a person is working
// in this checkout, wait". Dependency-free; Node 18+.
//
//   node session-lock.cjs start [--lock .llm-bus/session.lock]     (SessionStart hook)
//   node session-lock.cjs end   [--lock .llm-bus/session.lock]     (SessionEnd hook)
//
// The lock is a DIRECTORY of claims, one file per holder, and it must be the directory the waiter's --lock names.
// Every session writes and removes only its own file (s-<session_id>.json), so two sessions can never release each
// other's claim, and the waiter defers while ANY claim names a live process. The hook JSON arrives on stdin
// (session_id); the path is resolved against $CLAUDE_PROJECT_DIR (or the hook's cwd).
//
// start: does nothing when LLM_BUS_LOCK_HELD is set (the waiter started this session and holds its own claim).
//        Otherwise it finds the Claude Code process (the first non-shell ancestor of this hook, found with ps),
//        writes {"pid","by":"session","session_id","at"} to its own file, deletes claims whose process is dead,
//        and warns on stderr when another live claim exists (the waiter's exec may be running, or another session).
// end:   removes this session's own file, and only that.
//
// A session killed outright may never run its end hook: its claim names a dead pid, which the waiter and the next
// session delete. Fail-open: any error prints one stderr line and exits 0, so a lock problem never blocks a session.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh"]);

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** The first ancestor of this process that is not a shell, via ps (no shell involved). Falls back to our parent. */
function claudePid() {
  let pid = process.ppid;
  for (let hops = 0; hops < 8 && pid > 1; hops++) {
    let out = "";
    try {
      out = execFileSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return pid;
    }
    const m = /^(\d+)\s+(.*)$/.exec(out);
    if (!m) return pid;
    if (!SHELLS.has(path.basename(m[2]).replace(/^-/, ""))) return pid;
    pid = Number(m[1]);
  }
  return process.ppid;
}

function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/** Another live claim in the directory, or null. Dead claims are deleted; a half-written one younger than 5s is
 *  left alone (its writer is between open and write) and counts as live. */
function otherLive(dir, mine) {
  let live = null;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(dir, f);
    if (file === mine) continue;
    let held = null;
    try {
      held = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      /* torn or unreadable */
    }
    const pid = held && Number(held.pid);
    if (Number.isInteger(pid) && pid > 0) {
      if (pidAlive(pid)) {
        live = live || held;
        continue;
      }
    } else {
      try {
        if (Date.now() - fs.statSync(file).mtimeMs < 5000) {
          live = live || { pid: 0, by: "unknown" };
          continue;
        }
      } catch {
        continue;
      }
    }
    try {
      fs.unlinkSync(file);
    } catch {
      /* someone else removed it */
    }
  }
  return live;
}

function main() {
  const [mode, ...rest] = process.argv.slice(2);
  let lockArg = ".llm-bus/session.lock";
  for (let i = 0; i < rest.length; i++) if (rest[i] === "--lock" && rest[i + 1]) lockArg = rest[++i];
  if (mode !== "start" && mode !== "end") {
    process.stderr.write("[session-lock] usage: session-lock.cjs start|end [--lock <path>]\n");
    return;
  }
  const hook = readStdin();
  const base = process.env.CLAUDE_PROJECT_DIR || (typeof hook.cwd === "string" && hook.cwd) || process.cwd();
  const dir = path.resolve(base, lockArg);
  const sessionId = typeof hook.session_id === "string" ? hook.session_id : "";
  const safeId = (sessionId || `pid-${process.ppid}`).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  const mine = path.join(dir, `s-${safeId}.json`);

  if (mode === "end") {
    try {
      const held = JSON.parse(fs.readFileSync(mine, "utf8"));
      if (held && held.by === "session" && (!sessionId || held.session_id === sessionId)) fs.unlinkSync(mine);
    } catch {
      /* no claim of ours */
    }
    return;
  }

  if (process.env.LLM_BUS_LOCK_HELD) return;
  try {
    if (fs.statSync(dir).isFile()) fs.unlinkSync(dir); // an older install used one lock file: a directory replaces it
  } catch {
    /* no such path yet */
  }
  fs.mkdirSync(dir, { recursive: true });
  const pid = claudePid();
  fs.writeFileSync(mine, JSON.stringify({ pid, by: "session", session_id: sessionId, at: new Date().toISOString() }) + "\n");
  const other = otherLive(dir, mine);
  if (other) {
    process.stderr.write(`[session-lock] another claim is live on this checkout (${JSON.stringify(other.by ?? "?")}, pid ${JSON.stringify(other.pid)}): the waiter and this session may work the same board\n`);
  }
}

try {
  main();
} catch (e) {
  process.stderr.write(`[session-lock] ${e.message} (ignored: the session goes on without a lock)\n`);
}
process.exit(0);
