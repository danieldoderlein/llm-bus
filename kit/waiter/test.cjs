#!/usr/bin/env node
// Tests for waiter.cjs against a local mock of GET /api/wait. Zero dependencies.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const WAITER = path.join(__dirname, "waiter.cjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "waiter-test-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let passed = 0;
function assert(name, ok) {
  if (!ok) {
    console.error("FAIL: " + name);
    process.exit(1);
  }
  passed++;
}

/** A mock wake channel: `script` is a list of replies, one per request; the last repeats as 200 empty. */
function mock(script) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    const step = script.shift() || { status: 200, body: { cursor: 99, changed: [], posts: [] } };
    res.writeHead(step.status, { "content-type": "application/json" });
    res.end(JSON.stringify(step.body));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port })));
}

function run(port, args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [WAITER, "--url", "http://127.0.0.1:" + port, ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, out: out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)), err });
    });
  });
}

(async () => {
  // 1. First run prints a start line and saves the cursor; no token on argv.
  {
    const state = path.join(tmp, "c1");
    const m = await mock([{ status: 200, body: { cursor: 5 } }]);
    const r = await run(m.port, ["--once", "--state", state], { LLM_BUS_TOKEN: "t0ken" });
    m.server.close();
    assert("1 exits 0 with --once", r.code === 0);
    assert("1 start line", r.out.length === 1 && r.out[0].type === "start" && r.out[0].cursor === 5);
    assert("1 cursor saved", fs.readFileSync(state, "utf8").trim() === "5");
    assert("1 bearer token sent from the environment", m.seen[0].auth === "Bearer t0ken");
    assert("1 asks since=head on first run", m.seen[0].url.includes("since=head"));
  }
  // 2. A later run resumes from the saved cursor and prints task, post and comment pointers.
  {
    const state = path.join(tmp, "c2");
    fs.writeFileSync(state, "5\n");
    const m = await mock([
      { status: 200, body: { cursor: 9, changed: [{ task_id: 7, status: "todo" }], posts: [{ post_id: 3 }], comment_pointers: [{ task_id: 7, comment_id: 1 }] } },
    ]);
    const r = await run(m.port, ["--once", "--state", state], { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("2 resumes from the saved cursor", m.seen[0].url.includes("since=5"));
    assert("2 one line per change, tasks then posts then comments", r.out.map((o) => o.type).join(",") === "task,post,comment");
    assert("2 cursor advanced", fs.readFileSync(state, "utf8").trim() === "9");
  }
  // 3. --exec runs once per line with the line in LLM_BUS_EVENT, and the token is not passed on.
  {
    const state = path.join(tmp, "c3");
    const log = path.join(tmp, "exec.log");
    fs.writeFileSync(state, "1\n");
    const m = await mock([{ status: 200, body: { cursor: 2, changed: [{ task_id: 1 }, { task_id: 2 }] } }]);
    const cmd = `node -e "require('fs').appendFileSync(process.argv[1], (process.env.LLM_BUS_TOKEN || 'none') + ' ' + process.env.LLM_BUS_EVENT + '\\n')" ${JSON.stringify(log)}`;
    await run(m.port, ["--once", "--state", state, "--exec", cmd], { LLM_BUS_TOKEN: "secret" });
    m.server.close();
    const lines = fs.readFileSync(log, "utf8").trim().split("\n");
    assert("3 exec ran once per line", lines.length === 2);
    assert("3 the token is removed from the exec environment", lines.every((l) => l.startsWith("none ")));
  }
  // 4. Exit codes: 401 -> 2, 402 -> 3, 400 -> 4, other 4xx -> 5; missing token -> 1.
  for (const [status, code] of [[401, 2], [402, 3], [400, 4], [404, 5]]) {
    const m = await mock([{ status, body: { error: "x" } }]);
    const r = await run(m.port, ["--state", path.join(tmp, "c4-" + status)], { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("4 status " + status + " exits " + code, r.code === code);
  }
  {
    const m = await mock([]);
    const env = { ...process.env };
    delete env.LLM_BUS_TOKEN;
    const r = await new Promise((resolve) => {
      const c = spawn(process.execPath, [WAITER, "--url", "http://127.0.0.1:" + m.port, "--once"], { env, stdio: "ignore" });
      c.on("exit", (code) => resolve(code));
    });
    m.server.close();
    assert("4 no token exits 1", r === 1);
  }
  // 5. A 503 is retried, never read as "nothing new".
  {
    const state = path.join(tmp, "c5");
    const m = await mock([{ status: 503, body: {} }, { status: 200, body: { cursor: 4 } }]);
    const r = await run(m.port, ["--once", "--state", state], { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("5 retried after a 503 and then succeeded", r.code === 0 && m.seen.length === 2 && r.out[0].cursor === 4);
  }
  console.log("OK: " + passed + " cases");
})();
