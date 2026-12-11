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
function mock(script, repeat) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    const step = (repeat ? script[0] : script.shift()) || { status: 200, body: { cursor: 99, changed: [], posts: [] } };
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
  // 6. --skip-own drops this token's own task and comment rows (the reply's `actor`), keeps posts, and a reply
  // left with nothing still saves its cursor and runs nothing.
  {
    const state = path.join(tmp, "c6");
    const marks = path.join(tmp, "marks6");
    fs.writeFileSync(state, "1\n");
    const m = await mock([
      { status: 200, body: { cursor: 8, actor: "me/bot", changed: [{ task_id: 1, actor: "me/bot" }, { task_id: 2, actor: "pat" }], posts: [{ post_id: 4 }], comment_pointers: [{ task_id: 1, comment_id: 5, actor: "me/bot" }] } },
      { status: 200, body: { cursor: 9, actor: "me/bot", changed: [{ task_id: 3, actor: "me/bot" }], posts: [], comment_pointers: [] } },
    ]);
    const cmd = `cat >> ${JSON.stringify(marks)}; echo "@@ $LLM_BUS_EVENTS" >> ${JSON.stringify(marks)}`;
    const r1 = await run(m.port, ["--once", "--state", state, "--skip-own", "--batch", "--exec", cmd], { LLM_BUS_TOKEN: "t" });
    assert("6 own rows are dropped, the other actor's and the post kept", r1.out.map((o) => (o.task_id || "") + o.type).join(",") === "2task,post");
    const afterFirst = fs.readFileSync(marks, "utf8");
    assert("6 one batch exec: both lines on stdin, LLM_BUS_EVENTS=2", afterFirst.trim().split("\n").length === 3 && afterFirst.includes("@@ 2"));
    const r2 = await run(m.port, ["--once", "--state", state, "--skip-own", "--batch", "--exec", cmd], { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("6 an all-own reply runs nothing, saves its cursor and says so", fs.readFileSync(marks, "utf8") === afterFirst && fs.readFileSync(state, "utf8").trim() === "9" && /dropped 1 of 1/.test(r2.err) && r2.out.length === 0);
  }
  // 7. Without the flags the same replies run once per line (the defaults are untouched), and --batch, --lock and
  // --max-runs need --exec.
  {
    const state = path.join(tmp, "c7");
    const marks = path.join(tmp, "marks7");
    fs.writeFileSync(state, "1\n");
    const m = await mock([{ status: 200, body: { cursor: 8, actor: "me/bot", changed: [{ task_id: 1, actor: "me/bot" }, { task_id: 2, actor: "me/bot" }] } }]);
    await run(m.port, ["--once", "--state", state, "--exec", `cat >> ${JSON.stringify(marks)}`], { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("7 default: both own rows still run, one exec each", fs.readFileSync(marks, "utf8").trim().split("\n").length === 2);
    for (const f of [["--batch"], ["--lock", path.join(tmp, "x.lock")], ["--max-runs", "2"]]) {
      const m2 = await mock([]);
      const r = await run(m2.port, ["--once", "--state", path.join(tmp, "c7b"), ...f], { LLM_BUS_TOKEN: "t" });
      m2.server.close();
      assert("7 " + f[0] + " without --exec exits 1", r.code === 1 && /needs --exec/.test(r.err));
    }
  }
  // 8. --lock names a directory of claims, one file per holder. ANY live claim defers (no exec, cursor not saved, polled
  // about once a second); only when the last one is gone does one exec run. A dead pid's claim is deleted, the waiter's
  // own claim exists during the exec and is withdrawn after it, and what a claim says is logged escaped.
  {
    const state = path.join(tmp, "c8");
    const lock = path.join(tmp, "l8", "session.lock");
    const marks = path.join(tmp, "marks8");
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(state, "1\n");
    const holderA = spawn("sleep", ["30"]);
    const holderB = spawn("sleep", ["30"]);
    fs.writeFileSync(path.join(lock, "s-a.json"), JSON.stringify({ pid: holderA.pid, by: "ev\u001b[31mil" }) + "\n");
    fs.writeFileSync(path.join(lock, "s-b.json"), JSON.stringify({ pid: holderB.pid, by: "session" }) + "\n");
    const m = await mock([{ status: 200, body: { cursor: 8, actor: "me/bot", changed: [{ task_id: 2, actor: "pat" }] } }], true);
    const cmd = `cat >> ${JSON.stringify(marks)}; echo "lock=$LLM_BUS_LOCK_HELD" >> ${JSON.stringify(marks)}; ls ${JSON.stringify(lock)} >> ${JSON.stringify(marks)}; sleep 4`;
    const child = spawn(process.execPath, [WAITER, "--url", "http://127.0.0.1:" + m.port, "--state", state, "--timeout", "1", "--batch", "--lock", lock, "--exec", cmd], { env: { ...process.env, LLM_BUS_TOKEN: "t" }, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    await new Promise((r) => setTimeout(r, 3200));
    const polls = m.seen.length;
    assert("8 two live claims: no exec, cursor unchanged", !fs.existsSync(marks) && fs.readFileSync(state, "utf8").trim() === "1");
    assert("8 the deferral is logged once per holder and escaped, never raw", err.split("deferring").length === 2 && !err.includes("\u001b") && err.includes("\\u001b"));
    assert("8 about one poll a second, never hot", polls >= 2 && polls <= 5);
    holderA.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 2500));
    assert("8 one session ended: the other's claim still defers", !fs.existsSync(marks));
    holderB.kill("SIGKILL");
    for (let i = 0; i < 200 && !fs.existsSync(marks); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 150));
    child.kill("SIGTERM");
    await new Promise((r) => child.on("exit", r));
    m.server.close();
    const out = fs.existsSync(marks) ? fs.readFileSync(marks, "utf8") : "";
    assert("8 last claim gone: exactly one exec, with the lock directory in its environment", (out.match(/lock=/g) || []).length === 1 && out.includes("lock=" + lock));
    assert("8 during the exec the directory held the waiter's own claim and nothing else", /waiter-\d+\.json/.test(out) && !/s-[ab]\.json/.test(out));
    assert("8 a stop during the exec leaves the cursor and withdraws the waiter's own claim", fs.readFileSync(state, "utf8").trim() === "1" && fs.readdirSync(lock).length === 0);
    fs.writeFileSync(path.join(lock, "s-dead.json"), JSON.stringify({ pid: 99999999, by: "session" }) + "\n");
    const m3 = await mock([{ status: 200, body: { cursor: 9, actor: "me/bot", changed: [{ task_id: 3, actor: "pat" }] } }]);
    const r = await run(m3.port, ["--once", "--state", state, "--batch", "--lock", lock, "--exec", "true"], { LLM_BUS_TOKEN: "t" });
    m3.server.close();
    assert("8 a dead pid's claim is deleted and the exec runs", r.code === 0 && fs.readdirSync(lock).length === 0 && fs.readFileSync(state, "utf8").trim() === "9");
  }
  // 8a2. Between two waiters the EARLIER claim wins, whatever the pids (review round 2). A waiter that already holds
  // the lock (it may be executing) is never overridden by one that starts later, even when the later one has the lower
  // pid; a lower pid decides only a simultaneous start. The holder here is a live process with a HIGHER pid than the
  // waiter under test, so the old "lower pid wins" rule ignored it and ran alongside it.
  {
    const state = path.join(tmp, "c8a2");
    const lock = path.join(tmp, "l8a2", "session.lock");
    const marks = path.join(tmp, "marks8a2");
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(state, "1\n");
    // A young torn claim keeps the waiter deferring (first seconds) while the holder is set up.
    fs.writeFileSync(path.join(lock, "pending.json"), "");
    const m = await mock([{ status: 200, body: { cursor: 8, actor: "me/bot", changed: [{ task_id: 2, actor: "pat" }] } }], true);
    const child = spawn(process.execPath, [WAITER, "--url", "http://127.0.0.1:" + m.port, "--state", state, "--timeout", "1", "--batch", "--lock", lock, "--exec", `cat >> ${JSON.stringify(marks)}`], { env: { ...process.env, LLM_BUS_TOKEN: "t" }, stdio: ["ignore", "ignore", "ignore"] });
    const spare = [];
    let holder = null;
    for (let i = 0; i < 400 && !holder; i++) {
      const p = spawn("sleep", ["60"]);
      if (p.pid > child.pid) holder = p;
      else spare.push(p);
    }
    spare.forEach((p) => p.kill("SIGKILL"));
    assert("8a2 setup: a live process with a higher pid than the waiter", holder !== null);
    // The holder started a minute ago and is a waiter: it holds the lock.
    fs.writeFileSync(path.join(lock, `waiter-${holder.pid}.json`), JSON.stringify({ pid: holder.pid, by: "waiter", at: new Date(Date.now() - 60000).toISOString(), t: Date.now() - 60000 }) + "\n");
    fs.rmSync(path.join(lock, "pending.json"));
    await new Promise((r) => setTimeout(r, 2800));
    assert("8a2 an earlier waiter holds the lock: this later waiter does not run, though its pid is lower", !fs.existsSync(marks) && fs.readFileSync(state, "utf8").trim() === "1");
    // A holder that started LATER than this waiter does not block it.
    fs.writeFileSync(path.join(lock, `waiter-${holder.pid}.json`), JSON.stringify({ pid: holder.pid, by: "waiter", at: new Date(Date.now() + 600000).toISOString(), t: Date.now() + 600000 }) + "\n");
    for (let i = 0; i < 300 && !fs.existsSync(marks); i++) await new Promise((r) => setTimeout(r, 20));
    assert("8a2 a waiter that started later never blocks this one: it runs", fs.existsSync(marks));
    child.kill("SIGTERM");
    await new Promise((r) => child.on("exit", r));
    holder.kill("SIGKILL");
    m.server.close();
  }
  // 8b. --token-file is data: a command in it is never run or echoed (exit 2), the shape is checked, the environment wins.
  {
    const tf = path.join(tmp, "waiter.env");
    const ran = path.join(tmp, "RAN");
    const tok = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
    const env0 = { ...process.env };
    delete env0.LLM_BUS_TOKEN;
    fs.writeFileSync(tf, "LLM_BUS_TOKEN=" + tok + "\n", { mode: 0o600 });
    const m = await mock([], true);
    const r1 = await run(m.port, ["--once", "--state", path.join(tmp, "c8b"), "--token-file", tf], { ...env0 });
    assert("8b the token file authenticates (Authorization header carries its token)", r1.code === 0 && m.seen[0].auth === "Bearer " + tok);
    fs.writeFileSync(tf, tok + "\n", { mode: 0o600 });
    const r2 = await run(m.port, ["--once", "--state", path.join(tmp, "c8c"), "--token-file", tf], { ...env0 });
    assert("8b a file with only the token works", r2.code === 0);
    fs.writeFileSync(tf, "LLM_BUS_TOKEN=claude touch " + ran + ' --header "x"\n', { mode: 0o600 });
    const r3 = await run(m.port, ["--once", "--state", path.join(tmp, "c8d"), "--token-file", tf], { ...env0 });
    assert("8b a file with a command in it exits 2, runs nothing and is not echoed", r3.code === 2 && !fs.existsSync(ran) && !r3.err.includes("touch"));
    const r4 = await run(m.port, ["--once", "--state", path.join(tmp, "c8e"), "--token-file", tf], { ...process.env, LLM_BUS_TOKEN: "envtoken" });
    m.server.close();
    assert("8b the environment's token wins over the file", r4.code === 0);
  }
  // 9. --max-runs: the third reply inside the window is deferred, the cap is named, the cursor stays; old
  // entries age out.
  {
    const state = path.join(tmp, "c9");
    const marks = path.join(tmp, "marks9");
    fs.writeFileSync(state, "1\n");
    const reply = (c) => ({ status: 200, body: { cursor: c, actor: "me/bot", changed: [{ task_id: c, actor: "pat" }] } });
    const args = ["--once", "--state", state, "--batch", "--max-runs", "2", "--per", "3600", "--exec", `cat >> ${JSON.stringify(marks)}`];
    const m = await mock([reply(2), reply(3), reply(4), reply(5)]);
    await run(m.port, args, { LLM_BUS_TOKEN: "t" });
    await run(m.port, args, { LLM_BUS_TOKEN: "t" });
    const r3 = await run(m.port, args, { LLM_BUS_TOKEN: "t" });
    assert("9 third reply deferred: two execs, cap named, cursor kept", fs.readFileSync(marks, "utf8").trim().split("\n").length === 2 && /cap 2 per 3600s reached/.test(r3.err) && fs.readFileSync(state, "utf8").trim() === "3");
    const runs = JSON.parse(fs.readFileSync(state + ".runs", "utf8"));
    fs.writeFileSync(state + ".runs", JSON.stringify(runs.map((t) => t - 7200000)) + "\n");
    await run(m.port, args, { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("9 entries older than --per are pruned and the run goes ahead", fs.readFileSync(marks, "utf8").trim().split("\n").length === 3);
  }
  // 10. session-lock.cjs: every session writes and removes only its own claim file, so two sessions never release each
  // other's; a session opened while a waiter's claim is live still takes its own; dead claims are deleted; a session the
  // waiter started writes nothing; a young torn file is left alone; every error exits 0.
  {
    const SL = path.join(__dirname, "session-lock.cjs");
    const dir = path.join(tmp, "sl");
    const lockDir = path.join(dir, ".llm-bus", "session.lock");
    const hook = (mode, sid, env, args) =>
      new Promise((resolve) => {
        const c = spawn(process.execPath, [SL, mode, ...(args || [])], { env: { ...process.env, CLAUDE_PROJECT_DIR: dir, LLM_BUS_LOCK_HELD: "", ...(env || {}) }, stdio: ["pipe", "ignore", "pipe"] });
        let e = "";
        c.stderr.on("data", (d) => (e += d));
        c.on("exit", (code) => resolve({ code, err: e }));
        c.stdin.end(JSON.stringify({ session_id: sid }));
      });
    const claims = () => (fs.existsSync(lockDir) ? fs.readdirSync(lockDir).sort() : []);
    fs.mkdirSync(dir, { recursive: true });
    let r = await hook("start", "s1");
    const held = JSON.parse(fs.readFileSync(path.join(lockDir, "s-s1.json"), "utf8"));
    assert("10 start writes this session's own claim (by session, session id, the first non-shell ancestor's pid)", r.code === 0 && held.by === "session" && held.session_id === "s1" && held.pid === process.pid);
    // a second session from another process: its claim is separate and the first stays
    const other = spawn("sleep", ["30"]);
    fs.writeFileSync(path.join(lockDir, "s-s2.json"), JSON.stringify({ pid: other.pid, by: "session", session_id: "s2" }) + "\n");
    r = await hook("start", "s3");
    assert("10 a third session takes its own claim and warns that others are live", r.code === 0 && /another claim is live/.test(r.err) && claims().join() === "s-s1.json,s-s2.json,s-s3.json");
    await hook("end", "s3");
    assert("10 end removes that session's file and nobody else's", claims().join() === "s-s1.json,s-s2.json");
    await hook("end", "s1");
    assert("10 the first session ending leaves the second's claim", claims().join() === "s-s2.json");
    await hook("end", "never-started");
    assert("10 an end for a session that never started removes nothing", claims().join() === "s-s2.json");
    // a waiter's claim is live (its exec is running): a person's session still takes its own
    const w = spawn("sleep", ["30"]);
    fs.writeFileSync(path.join(lockDir, "waiter-" + w.pid + ".json"), JSON.stringify({ pid: w.pid, by: "waiter" }) + "\n");
    r = await hook("start", "s4");
    assert("10 a session opened while the waiter's exec runs still takes its own claim", claims().includes("s-s4.json") && /another claim is live/.test(r.err));
    await hook("end", "s4");
    other.kill("SIGKILL");
    w.kill("SIGKILL");
    await new Promise((x) => setTimeout(x, 200));
    r = await hook("start", "s5");
    assert("10 dead claims are deleted by the next session", claims().join() === "s-s5.json" && !/another claim/.test(r.err));
    await hook("end", "s5");
    fs.writeFileSync(path.join(lockDir, "torn.json"), "");
    await hook("start", "s6");
    assert("10 a half-written file younger than 5s is left alone", claims().includes("torn.json"));
    fs.rmSync(path.join(lockDir, "torn.json"));
    await hook("end", "s6");
    r = await hook("start", "s7", { LLM_BUS_LOCK_HELD: lockDir });
    assert("10 a session the waiter started writes nothing", r.code === 0 && claims().length === 0);
    fs.writeFileSync(path.join(dir, "blocked"), "a file, not a directory\n");
    r = await hook("start", "s8", {}, ["--lock", "blocked/x/session.lock"]);
    assert("10 an error is fail-open: exit 0 with a stderr note", r.code === 0 && /ignored/.test(r.err));
    // an older install's single lock FILE is replaced by the directory
    fs.rmSync(lockDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(lockDir), { recursive: true });
    fs.writeFileSync(lockDir, JSON.stringify({ pid: 99999999, by: "session" }) + "\n");
    await hook("start", "s9");
    assert("10 an older single lock file is replaced by the claims directory", fs.statSync(lockDir).isDirectory() && claims().join() === "s-s9.json");
  }
  console.log("OK: " + passed + " cases");
})();
