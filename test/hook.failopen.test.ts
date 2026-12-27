// FAIL-OPEN guardrail for the reconcile hook (UNIT G). NO database, NO _setup.
//
// This is the single most important behavioral guarantee in the kit: when the LLM Bus
// service is unreachable, the reconcile hook must WARN, record the skip, and EXIT 0 -
// never block. We prove it by pointing the hook at a dead port (127.0.0.1:1) so the
// network call fails fast, then asserting exit 0 + a warning + a pending.log entry.
//
// We run the real .mjs as a subprocess (the way git/Claude invoke it), in a throwaway
// temp cwd, so the test touches no network service and no database.
//
// Cases 3 to 9 answer the hook from a stub on a local port: an agent that reaches several projects.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const HOOK = join(here, "..", "kit", "hooks", "reconcile-hook.mjs");

const failures: string[] = [];
function check(cond: boolean, msg: string): void {
  if (!cond) failures.push(msg);
}

function run(args: string[], cwd: string, configPath: string) {
  return spawnSync(process.execPath, [HOOK, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      LLM_BUS_CONFIG: configPath,
      // A token must be present so the hook attempts the network call (which then fails
      // against the dead port) rather than short-circuiting on "no token".
      LLM_BUS_TOKEN: "test-token-not-real",
      // Make sure no stray override leaks in from the runner's environment.
      LLM_BUS_OVERRIDE: "",
    },
  });
}

type Call = { name: string; arguments: Record<string, unknown> };

/**
 * Run the hook against a stub bus whose agent reaches two projects, "alpha" (its default) and "beta". Number 45 is
 * taken by somebody else, in beta only. `policy` is the server's PROJECT_ARG_POLICY.
 */
async function runAgainstStub(
  policy: "warn" | "require",
  project: string | undefined,
  file: string,
  opts: { prepare?: (dir: string) => string[] | { args: string[]; cwd: string }; refuseClaim?: boolean } = {},
) {
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const msg = JSON.parse(raw) as { id: number; method: string; params: Call };
      const send = (result: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
      };
      if (msg.method !== "tools/call") return send({});
      calls.push(msg.params);
      const { name, arguments: a } = msg.params;
      const refuse = (text: string) => send({ isError: true, content: [{ type: "text", text }] });
      if (a.project !== undefined && a.project !== "alpha" && a.project !== "beta")
        return refuse("You are not a member of that project.");
      if (name === "claim" && opts.refuseClaim) return refuse("This project is paused.");
      const unnamed = a.project === undefined && name !== "whoami";
      const list = 'This connection reaches 2 projects, so this call must name one: project:"<slug>" (alpha, beta).';
      if (unnamed && policy === "require") return refuse(list);
      const events = a.project === "beta" ? [{ actor: "someone-else", payload: { number: 45 } }] : [];
      const data =
        name === "whoami" ? { actor: "me" } : name === "query_events" ? { events } : { number: 46, formatted: "046" };
      send({ content: [{ type: "text", text: JSON.stringify(unnamed ? { ...data, _project_required: list } : data) }] });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "llm-bus-stub-"));
  const configPath = join(dir, "llm-bus.config.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
      tokenEnv: "LLM_BUS_TOKEN",
      ...(project === undefined ? {} : { project }),
      sequences: { "docs/decisions/*.md": "adr" },
    }),
  );
  const prepared = opts.prepare?.(dir) ?? ["--file", file];
  const { args, cwd } = Array.isArray(prepared) ? { args: prepared, cwd: dir } : prepared;
  const child = spawn(process.execPath, [HOOK, ...args], {
    cwd,
    env: { ...process.env, LLM_BUS_CONFIG: configPath, LLM_BUS_TOKEN: "test-token-not-real", LLM_BUS_OVERRIDE: "" },
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const status = await new Promise<number | null>((r) => child.on("close", r));
  await new Promise((r) => server.close(r));
  const log = join(dir, ".llm-bus", "pending.log");
  return { status, stderr, calls, pending: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");

function git(dir: string, ...a: string[]): void {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], {
    cwd: dir,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
}

async function main(): Promise<void> {
  // A temp dir holding the config; a separate temp dir as the cwd (where .llm-bus/ lands).
  const cfgDir = mkdtempSync(join(tmpdir(), "llm-bus-cfg-"));
  const configPath = join(cfgDir, "llm-bus.config.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      // Dead port: connection refused / unreachable within the hook's 1500ms ceiling.
      endpoint: "http://127.0.0.1:1/mcp",
      tokenEnv: "LLM_BUS_TOKEN",
      sequences: { "docs/decisions/*.md": "adr" },
    }),
  );

  // CASE 1: a governed, numbered file with the service unreachable => FAIL OPEN.
  const cwd1 = mkdtempSync(join(tmpdir(), "llm-bus-run1-"));
  const r1 = run(["--file", "docs/decisions/045-example.md"], cwd1, configPath);

  check(r1.status === 0, `case1: expected exit 0 (FAIL OPEN), got ${r1.status}`);
  const warned = /unreachable/i.test(r1.stderr ?? "");
  check(warned, `case1: expected an "unreachable" warning on stderr, got: ${JSON.stringify(r1.stderr)}`);
  const pendingPath = join(cwd1, ".llm-bus", "pending.log");
  check(existsSync(pendingPath), `case1: expected ${pendingPath} to exist`);
  if (existsSync(pendingPath)) {
    const body = readFileSync(pendingPath, "utf8");
    check(/045-example\.md/.test(body), `case1: pending.log missing the file entry: ${JSON.stringify(body)}`);
  }

  // CASE 2: a file matching NO glob => exit 0, no reconcile attempted, no pending entry.
  const cwd2 = mkdtempSync(join(tmpdir(), "llm-bus-run2-"));
  const r2 = run(["--file", "README.md"], cwd2, configPath);

  check(r2.status === 0, `case2: expected exit 0, got ${r2.status}`);
  const noPending = !existsSync(join(cwd2, ".llm-bus", "pending.log"));
  check(noPending, `case2: README.md matches no glob; expected NO pending.log, but one was written`);

  // CASE 3: several projects, none named, and the server refuses => proceed, and SAY the check did not run and why.
  // "unreachable" would send the reader to the network when the cure is one line in the config.
  const f = "docs/decisions/045-example.md";
  const r3 = await runAgainstStub("require", undefined, f);
  check(r3.status === 0, `case3: a refused call must not block, got ${r3.status}`);
  check(
    /not checked/i.test(r3.stderr) && /"project"/.test(r3.stderr) && /llm-bus\.config\.json/.test(r3.stderr) && /alpha, beta/.test(r3.stderr),
    `case3: the warning must say the number was not checked, the projects, and where to name one, got ${r3.stderr}`,
  );
  check(!/unreachable/i.test(r3.stderr), `case3: the service answered, so it is not unreachable, got ${r3.stderr}`);
  check(/refused adr 45/.test(r3.pending), `case3: the skip must be recorded, got ${JSON.stringify(r3.pending)}`);
  check(!r3.calls.some((c) => c.name === "claim"), "case3: nothing may be claimed after a refusal");

  // CASE 4: the config names the project => every call carries it, and the clash there is found.
  const r4 = await runAgainstStub("require", "beta", f);
  check(r4.status === 1 && /COLLISION/.test(r4.stderr), `case4: expected the clash in beta, got ${r4.status} ${r4.stderr}`);
  check(
    r4.calls.length === 2 && r4.calls.every((c) => c.arguments.project === "beta"),
    `case4: every call must name the project, got ${JSON.stringify(r4.calls)}`,
  );
  const newFile = (path: string) => ({
    prepare: (dir: string) => {
      git(dir, "init", "-q");
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      writeFileSync(join(dir, path), body);
      git(dir, "add", "docs");
      return ["--staged"];
    },
  });
  const free = "docs/decisions/046-example.md";
  const r4b = await runAgainstStub("require", "beta", "", newFile(free));
  const claimed = r4b.calls.find((c) => c.name === "claim");
  check(r4b.status === 0 && claimed?.arguments.project === "beta", `case4: the claim must name the project, got ${JSON.stringify(r4b.calls)}`);

  // CASE 5: a server that only warns answers for the DEFAULT project, which may be the wrong one => not checked, no
  // block on another project's number, and nothing claimed in another project's ledger.
  const r5 = await runAgainstStub("warn", "", f);
  check(r5.status === 0 && /not checked/i.test(r5.stderr) && /"project"/.test(r5.stderr), `case5: got ${r5.status} ${r5.stderr}`);
  check(
    r5.calls.length === 2 && r5.calls.every((c) => !("project" in c.arguments)),
    `case5: an empty project in the config is no project, and nothing may be claimed, got ${JSON.stringify(r5.calls)}`,
  );

  // CASE 6: a project the key cannot reach => proceed, not checked, and the config is named.
  const r6 = await runAgainstStub("require", "gamma", f);
  check(r6.status === 0 && /not checked/i.test(r6.stderr) && /"project"/.test(r6.stderr), `case6: got ${r6.status} ${r6.stderr}`);

  // CASE 7: only a NEW number is checked. A colleague's committed 045 may be edited, deleted or retitled; a new file
  // with their number, or a rename onto it, is the clash.
  const repo = (committed: string) => (dir: string) => {
    git(dir, "init", "-q");
    mkdirSync(join(dir, "docs/decisions"), { recursive: true });
    writeFileSync(join(dir, committed), body);
    git(dir, "add", "docs");
    git(dir, "commit", "-q", "--no-verify", "-m", "base");
  };
  const staged = (committed: string, change: (dir: string) => void) => ({
    prepare: (dir: string) => {
      repo(committed)(dir);
      change(dir);
      return ["--staged"];
    },
  });
  const edit = (dir: string) => {
    writeFileSync(join(dir, f), body + "\nmore");
    git(dir, "add", "docs");
  };
  const allowed: [string, (dir: string) => void][] = [
    ["editing", edit],
    ["deleting", (d) => git(d, "rm", "-q", f)],
    ["retitling", (d) => git(d, "mv", f, "docs/decisions/045-new-title.md")],
    [
      "retitling and rewriting",
      (d) => {
        git(d, "rm", "-q", f);
        mkdirSync(join(d, "docs/decisions"), { recursive: true });
        writeFileSync(join(d, "docs/decisions/045-new-title.md"), "all new words");
        git(d, "add", "docs");
      },
    ],
    [
      "squash-merging",
      (d) => {
        git(d, "rm", "-q", f);
        git(d, "commit", "-q", "--no-verify", "-m", "without it");
        git(d, "checkout", "-q", "-b", "colleague", "HEAD~1");
        git(d, "checkout", "-q", "-");
        git(d, "checkout", "-q", "colleague", "--", f);
      },
    ],
  ];
  for (const [what, change] of allowed) {
    const r = await runAgainstStub("require", "beta", "", staged(f, change));
    check(r.status === 0 && r.calls.length === 0, `case7: ${what} a committed file is not a clash, got ${r.status} ${r.stderr}`);
  }
  const added = await runAgainstStub("require", "beta", "", staged("docs/decisions/001-first.md", edit));
  check(added.status === 1, `case7: a new file with a taken number is a clash, got ${added.status} ${added.stderr}`);
  const renamed = await runAgainstStub(
    "require", "beta", "", staged("docs/decisions/001-first.md", (d) => git(d, "mv", "docs/decisions/001-first.md", f)),
  );
  check(renamed.status === 1, `case7: a rename onto a taken number is a clash, got ${renamed.status} ${renamed.stderr}`);

  // CASE 8: Claude Code hands over an ABSOLUTE path. A new file is checked, a committed one is not.
  const absolute = (committed: string) => ({
    prepare: (dir: string) => {
      repo(committed)(dir);
      writeFileSync(join(dir, f), body + "\nmore");
      return ["--file", join(dir, f)];
    },
  });
  const absNew = await runAgainstStub("require", "beta", "", absolute("docs/decisions/001-first.md"));
  check(absNew.status === 1, `case8: an absolute path must match the globs, got ${absNew.status} ${absNew.stderr}`);
  const absOld = await runAgainstStub("require", "beta", "", absolute(f));
  check(absOld.status === 0 && absOld.calls.length === 0, `case8: editing a committed file is not a clash, got ${absOld.status} ${absOld.stderr}`);

  // macOS may hand over an accent as two characters; git stores it as one.
  const accent = await runAgainstStub("require", "beta", "", {
    prepare: (dir) => {
      repo("docs/decisions/045-\u00e9.md")(dir);
      return ["--file", join(dir, "docs/decisions/045-e\u0301.md")];
    },
  });
  check(accent.status === 0 && accent.calls.length === 0, `case8: a committed file with an accent is no clash, got ${accent.stderr}`);

  // The file may be in another checkout than the session: its own repo decides whether it is new.
  const elsewhere = (committed: string) => ({
    prepare: () => {
      const other = mkdtempSync(join(tmpdir(), "llm-bus-other-"));
      repo(committed)(other);
      writeFileSync(join(other, f), body + "\nmore");
      return ["--file", join(other, f)];
    },
  });
  const otherNew = await runAgainstStub("require", "beta", "", elsewhere("docs/decisions/001-first.md"));
  check(otherNew.status === 1, `case8: a clash in another checkout is found, got ${otherNew.status} ${otherNew.stderr}`);
  const otherOld = await runAgainstStub("require", "beta", "", elsewhere(f));
  check(otherOld.status === 0 && otherOld.calls.length === 0, `case8: a committed file in another checkout is no clash, got ${otherOld.stderr}`);
  // A config in a subfolder: a path given from there matches as written.
  const sub = await runAgainstStub("require", "beta", "", {
    prepare: () => {
      const outer = mkdtempSync(join(tmpdir(), "llm-bus-outer-"));
      git(outer, "init", "-q");
      mkdirSync(join(outer, "pkg/docs/decisions"), { recursive: true });
      writeFileSync(join(outer, "pkg", f), body);
      return { args: ["--file", f], cwd: join(outer, "pkg") };
    },
  });
  check(sub.status === 1, `case8: a path relative to the config's folder must match, got ${sub.status} ${sub.stderr}`);
  // Every save runs this mode, so it never claims: three saves would use up three numbers.
  const save = await runAgainstStub("require", "beta", free);
  check(
    save.status === 0 && !save.calls.some((c) => c.name === "claim") && /not claimed/.test(save.stderr),
    `case8: a save must not claim, got ${save.status} ${save.stderr}`,
  );

  // CASE 9: the lookup is answered and only the claim is refused (a paused project) => the number WAS checked.
  const r9 = await runAgainstStub("require", "beta", "", { ...newFile(free), refuseClaim: true });
  check(
    r9.status === 0 && /could not be claimed/.test(r9.stderr) && /paused/.test(r9.stderr) && !/not checked/i.test(r9.stderr),
    `case9: got ${r9.status} ${r9.stderr}`,
  );

  if (failures.length) {
    console.error(`FAIL hook.failopen:\n  - ${failures.join("\n  - ")}`);
    process.exit(1);
  }
  console.log(
    "OK hook.failopen: service unreachable -> exit 0 + warning + pending.log; non-matching file -> exit 0, no pending; several projects -> named from the config, or said to be unchecked.",
  );
}

main().catch((err) => {
  console.error("FAIL hook.failopen:", err);
  process.exit(1);
});
