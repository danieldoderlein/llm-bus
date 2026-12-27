#!/usr/bin/env node
// Tests for reconcile-hook.mjs against a local mock MCP endpoint. Zero dependencies.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "reconcile-hook.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reconcile-test-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let passed = 0;
function assert(name, ok) {
  if (!ok) {
    console.error("FAIL: " + name);
    process.exit(1);
  }
  passed++;
}

/** Mock MCP: initialize, whoami (actor "me"), query_events (the given claim events), claim. */
function mock(events) {
  const claims = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const rpc = JSON.parse(body);
      let result = {};
      if (rpc.method === "tools/call") {
        const n = rpc.params.name;
        let payload = {};
        if (n === "whoami") payload = { actor: "me" };
        if (n === "query_events") payload = { events };
        if (n === "claim") {
          claims.push(rpc.params.arguments.sequence);
          payload = { formatted: "046" };
        }
        result = { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s1" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, claims, port: server.address().port })));
}

function run(args, cwd, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [HOOK, ...args], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    c.stderr.on("data", (d) => (err += d));
    c.on("exit", (code) => resolve({ code, err }));
  });
}

function repoWith(port) {
  const dir = fs.mkdtempSync(path.join(tmp, "r-"));
  fs.writeFileSync(
    path.join(dir, "llm-bus.config.json"),
    JSON.stringify({ endpoint: `http://127.0.0.1:${port}/mcp`, tokenEnv: "LLM_BUS_TOKEN", sequences: { "docs/adr/*.md": "adr" } }),
  );
  return dir;
}

(async () => {
  const FILE = "docs/adr/045-foo.md";
  // 1. No config: fail open.
  {
    const dir = fs.mkdtempSync(path.join(tmp, "n-"));
    const r = await run(["--file", FILE], dir, { LLM_BUS_TOKEN: "t" });
    assert("1 no config proceeds", r.code === 0);
  }
  // 2. No token: fail open, with a warning.
  {
    const m = await mock([]);
    const env = { LLM_BUS_TOKEN: "" };
    const r = await run(["--file", FILE], repoWith(m.port), env);
    m.server.close();
    assert("2 no token proceeds with a warning", r.code === 0 && r.err.includes("unreachable"));
  }
  // 3. A file outside any governed glob is ignored.
  {
    const m = await mock([]);
    const r = await run(["--file", "src/app.js"], repoWith(m.port), { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("3 ungoverned file ignored", r.code === 0);
  }
  // 4. A number claimed by someone else is a confirmed collision: exit 1 with the next number.
  {
    const m = await mock([{ actor: "other/agent", payload: { number: 45 } }]);
    const r = await run(["--file", FILE], repoWith(m.port), { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("4 collision blocks", r.code === 1 && r.err.includes("COLLISION") && r.err.includes("46 instead"));
  }
  // 5. A number claimed by me is the normal flow.
  {
    const m = await mock([{ actor: "me", payload: { number: 45 } }]);
    const r = await run(["--file", FILE], repoWith(m.port), { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("5 own claim proceeds", r.code === 0 && !r.err.includes("COLLISION"));
  }
  // 6. An unclaimed number is claimed on the ledger by a commit (--staged), never by a save (--file).
  {
    const m = await mock([]);
    const dir = repoWith(m.port);
    const saved = await run(["--file", FILE], dir, { LLM_BUS_TOKEN: "t" });
    assert("6a a save claims nothing", saved.code === 0 && m.claims.length === 0 && saved.err.includes("not claimed"));
    fs.mkdirSync(path.join(dir, path.dirname(FILE)), { recursive: true });
    fs.writeFileSync(path.join(dir, FILE), "x\n");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", "docs"], { cwd: dir });
    const r = await run(["--staged"], dir, { LLM_BUS_TOKEN: "t" });
    m.server.close();
    assert("6b unclaimed number is claimed, commit proceeds", r.code === 0 && m.claims.length === 1);
  }
  // 7. The service being down never blocks.
  {
    const m = await mock([]);
    const dir = repoWith(m.port);
    m.server.close();
    const r = await run(["--file", FILE], dir, { LLM_BUS_TOKEN: "t" });
    assert("7 unreachable service proceeds", r.code === 0 && r.err.includes("unreachable"));
  }
  // 8. The override always proceeds, even on a collision.
  {
    const m = await mock([{ actor: "other/agent", payload: { number: 45 } }]);
    const r = await run(["--file", FILE], repoWith(m.port), { LLM_BUS_TOKEN: "t", LLM_BUS_OVERRIDE: "1" });
    m.server.close();
    assert("8 override proceeds", r.code === 0 && r.err.includes("override-used"));
  }
  // The git hook runs the kit's copy in the repo, even with an older copy left next to the hook itself.
  {
    const dir = fs.mkdtempSync(path.join(tmp, "g-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const hooks = path.join(dir, ".git", "hooks");
    const kit = path.join(dir, ".llm-bus", "kit", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    fs.mkdirSync(kit, { recursive: true });
    fs.copyFileSync(path.join(path.dirname(HOOK), "pre-commit"), path.join(hooks, "pre-commit"));
    fs.writeFileSync(path.join(hooks, "reconcile-hook.mjs"), 'console.log("beside the hook");\n');
    fs.writeFileSync(path.join(kit, "reconcile-hook.mjs"), 'console.log("the kit in the repo");\n');
    const go = () => execFileSync("bash", [path.join(hooks, "pre-commit")], { cwd: dir, encoding: "utf8" }).trim();
    assert("git hook prefers the kit in the repo", go() === "the kit in the repo");
    fs.rmSync(path.join(kit, "reconcile-hook.mjs"));
    assert("git hook falls back to the copy beside it", go() === "beside the hook");
  }
  console.log("OK: " + passed + " cases");
})();
