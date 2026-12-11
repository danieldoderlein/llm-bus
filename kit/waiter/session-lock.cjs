#!/usr/bin/env node
// LLM Bus session lock: a Claude Code SessionStart / SessionEnd hook that tells the waiter "a person is working
// in this checkout, wait". Dependency-free; Node 18+.
//
//   node session-lock.cjs start [--lock .llm-bus/session.lock]     (SessionStart hook)
//   node session-lock.cjs end   [--lock .llm-bus/session.lock]     (SessionEnd hook)
//
// The hook JSON arrives on stdin (session_id). The lock path is resolved against $CLAUDE_PROJECT_DIR (or the
// hook's cwd), and must be the same file the waiter's --lock names.
//
// start: does nothing when LLM_BUS_LOCK_HELD is set (the waiter started this session and already holds the lock).
//        Otherwise it finds the Claude Code process (the first non-shell ancestor of this hook, found with ps),
//        and writes {"pid","by":"session","session_id","at"} with O_EXCL. If a live process already holds the
//        file it warns on stderr and leaves it alone. A file whose pid is dead is replaced.
// end:   removes the file only if it still names this session_id.
//
// A session killed by SIGHUP may never run its end hook: the waiter takes over a lock whose pid is dead.
// Fail-open: any error prints one stderr line and exits 0, so a lock problem never blocks a session.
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
  const file = path.resolve(base, lockArg);
  const sessionId = typeof hook.session_id === "string" ? hook.session_id : "";

  if (mode === "end") {
    try {
      const held = JSON.parse(fs.readFileSync(file, "utf8"));
      if (held && held.by === "session" && sessionId && held.session_id === sessionId) fs.unlinkSync(file);
    } catch {
      /* no lock, or not ours */
    }
    return;
  }

  if (process.env.LLM_BUS_LOCK_HELD) return;
  const pid = claudePid();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, JSON.stringify({ pid, by: "session", session_id: sessionId, at: new Date().toISOString() }) + "\n");
      fs.closeSync(fd);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    let held = null;
    try {
      held = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      /* torn file */
    }
    const hp = held && Number(held.pid);
    if (Number.isInteger(hp) && hp > 0 && pidAlive(hp)) {
      if (hp !== pid) process.stderr.write(`[session-lock] another session or the waiter holds this checkout (${held.by || "?"}, pid ${hp}): the waiter and this session may work the same board\n`);
      return;
    }
    try {
      fs.unlinkSync(file);
    } catch {
      /* gone already */
    }
  }
}

try {
  main();
} catch (e) {
  process.stderr.write(`[session-lock] ${e.message} (ignored: the session goes on without a lock)\n`);
}
process.exit(0);
