#!/usr/bin/env python3
"""Prove that an upgrade of a project's instruction text lost no rule unseen.

Every sentence of the old CLAUDE.md, .claude/rules/ and .claude/agents/ files gets a row in
<map dir>/rule-map.tsv, and the row must hold against the files as they are now.

    python3 rule-map.py draft <map dir> [--main REF] [--base REF]
    python3 rule-map.py check <map dir> [--main REF]
    python3 rule-map.py section <map dir> "<old heading>" --reason "<why>" | --moved-to <file>
    python3 rule-map.py history <map dir>

Run from inside the project, on the upgrade branch. The old version is a commit on the main line:
where the branch left it, unless --base names another. `draft` writes it to <map dir>/base, and the
other runs read it there, so nothing depends on a shell variable. `draft` may be run as often as
needed: it keeps the rows that were filled in by hand and redoes the rest. `section` gives each TODO
row under one old heading the same outcome: history with the reason, or moved word for word.

Columns: source, line, outcome, file, phrase, sentence.
kept       the sentence is still in its own file (phrase "=")
shortened  the phrase is in the named file
moved      the phrase is in the named file, and CLAUDE.md or the old file names that file
history    not a rule, or replaced: phrase holds the reason; with a file, words from that file
TODO (still to fill in) fails the check.
"=" stands for the whole sentence. Phrases joined by " && " must all be there.
"""

from __future__ import annotations

import argparse
import csv
import re
import subprocess
import sys
from pathlib import Path

MAIN_FILE = "CLAUDE.md"
FOLDERS = (".claude/rules", ".claude/agents")
HEADER = ["source", "line", "outcome", "file", "phrase", "sentence"]
OUTCOMES = ("kept", "shortened", "moved", "history")


class Refused(Exception):
    """The run cannot prove anything; say why and fail."""


def git(*args: str, root: Path | None = None) -> str:
    run = subprocess.run(
        ["git", *(["-C", str(root)] if root else []), *args], capture_output=True, text=True
    )
    if run.returncode:
        raise Refused(f"git {' '.join(args)}: {run.stderr.strip() or 'failed'}")
    return run.stdout


def norm(text: str) -> str:
    return " ".join(text.split())


def sentences(text: str):
    """Yield (line number, sentence). A list number stays with the sentence after it."""
    for number, line in enumerate(text.split("\n"), 1):
        if not line.strip() or set(line.strip()) <= set("|-: "):
            continue
        whole = line.lstrip().startswith("|")
        parts = [line] if whole else re.split(r"(?<=[.!?])\s+(?=[A-Z(`*\"-])", line)
        held = ""
        for part in parts:
            part = norm(held + " " + part)
            held = ""
            if re.fullmatch(r"(- )?\**\d+\.\**", part):
                held = part
                continue
            yield number, part
        if held:
            yield number, held


def commit(root: Path, name: str) -> str:
    if not name.strip():
        raise Refused("the base commit is empty")
    run = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "--verify", "--quiet", f"{name.strip()}^{{commit}}"],
        capture_output=True,
        text=True,
    )
    if run.returncode or not run.stdout.strip():
        raise Refused(f"{name.strip()!r} is not a commit in this repo")
    return run.stdout.strip()


def main_line(root: Path, given: str | None) -> str:
    if given is not None:
        return commit(root, given)
    for name in ("refs/remotes/origin/HEAD", "refs/remotes/origin/main"):
        try:
            return commit(root, name)
        except Refused:
            continue
    raise Refused("no origin/HEAD or origin/main here; name the main line with --main")


def checked_base(root: Path, name: str, main: str) -> str:
    """The base must be old text: a commit of the main line whose CLAUDE.md is not today's."""
    base = commit(root, name)
    ancestor = ["git", "-C", str(root), "merge-base", "--is-ancestor", base, main]
    if subprocess.run(ancestor, capture_output=True).returncode:
        raise Refused(
            f"base {base[:12]} is not on the main line, so it may hold the upgrade already"
        )
    now = root / MAIN_FILE
    if not now.is_file():
        raise Refused(f"there is no {MAIN_FILE} now")
    if git("show", f"{base}:{MAIN_FILE}", root=root) == now.read_text(encoding="utf-8"):
        raise Refused(f"{MAIN_FILE} at base {base[:12]} equals the one now: nothing to prove")
    return base


def old_sentences(root: Path, base: str) -> list[tuple[str, str, str]]:
    listed = git("ls-tree", "-r", "-z", "--name-only", base, "--", *FOLDERS, root=root).split("\0")
    files = [MAIN_FILE, *sorted(f for f in listed if f.endswith(".md"))]
    return [
        (name, str(number), sentence)
        for name in files
        for number, sentence in sentences(git("show", f"{base}:{name}", root=root))
    ]


def now_text(root: Path, name: str) -> str | None:
    target = (root / name).resolve()
    if not target.is_file() or root.resolve() not in target.parents:
        return None
    return norm(target.read_text(encoding="utf-8"))


def names_file(text: str | None, path: str) -> bool:
    if text is None:
        return False
    decision = re.match(r"docs/decisions/(\d{3,})-", path)
    if decision and re.search(rf"[Dd]ecisions? [\d, ]*\b{decision[1]}\b", text):
        return True
    return path in text


def read_rows(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    with path.open(newline="", encoding="utf-8") as handle:
        rows = list(csv.reader(handle, delimiter="\t", quoting=csv.QUOTE_NONE))
    if not rows or rows[0] != HEADER:
        raise Refused(f"{path} does not start with the columns {', '.join(HEADER)}")
    for number, row in enumerate(rows[1:], 2):
        if len(row) != len(HEADER):
            raise Refused(f"{path} line {number} has {len(row)} columns, not {len(HEADER)}")
    return rows[1:]


def drafted_rows(folder: Path) -> list[list[str]]:
    table = folder / "rule-map.tsv"
    if not table.is_file():
        raise Refused(f"{table} is missing; run draft first")
    return read_rows(table)


def draft(root: Path, folder: Path, main: str, given: str | None) -> int:
    base_file = folder / "base"
    recorded = base_file.read_text().strip() if base_file.is_file() else None
    if given is None and recorded is None:
        given = git("merge-base", "HEAD", main, root=root).strip()
    base = checked_base(root, recorded if given is None else given, main)
    if recorded is not None and commit(root, recorded) != base:
        raise Refused(f"{base_file} names {recorded[:12]}; delete it to start from another base")
    table = folder / "rule-map.tsv"
    by_hand: dict[tuple[str, str, str], list[list[str]]] = {}
    for row in read_rows(table):
        if row[2] not in ("kept", "TODO"):
            by_hand.setdefault((row[0], row[1], row[5]), []).append(row)
    rows = []
    for source, number, sentence in old_sentences(root, base):
        text = now_text(root, source)
        hand = by_hand.get((source, number, sentence))
        if text is not None and sentence in text:
            rows.append([source, number, "kept", source, "=", sentence])
        elif hand:
            rows += hand
        else:
            rows.append([source, number, "TODO", "", "", sentence])
    folder.mkdir(parents=True, exist_ok=True)
    base_file.write_text(base + "\n")
    table.write_text("".join("\t".join(row) + "\n" for row in [HEADER, *rows]), encoding="utf-8")
    todo = sum(row[2] == "TODO" for row in rows)
    files = len({row[0] for row in rows})
    print(f"base {base[:12]}: {len(rows)} rows from {files} files, {todo} to fill in")
    return 0


def check(root: Path, folder: Path, main: str) -> int:
    base_file = folder / "base"
    if not base_file.is_file():
        raise Refused(f"{base_file} is missing; run draft first")
    base = checked_base(root, base_file.read_text(), main)
    rows = drafted_rows(folder)
    wanted = old_sentences(root, base)
    have = {(row[0], row[1], row[5]) for row in rows}
    failures = [
        f"no row: {source} line {number}: {sentence[:90]}"
        for source, number, sentence in wanted
        if (source, number, sentence) not in have
    ]
    known = set(wanted)
    counts: dict[str, int] = {}
    for source, number, outcome, path, phrase, sentence in rows:
        where = f"{source} line {number} ({outcome}): {sentence[:60]}"
        counts[outcome] = counts.get(outcome, 0) + 1
        if (source, number, sentence) not in known:
            failures.append(f"row for no old sentence: {where}")
        if outcome == "TODO":
            failures.append(f"still to fill in: {where}")
            continue
        if outcome not in OUTCOMES:
            failures.append(f"unknown outcome: {where}")
            continue
        if not phrase.strip():
            need = "a reason" if outcome == "history" else "a phrase"
            failures.append(f"{need} is missing: {where}")
            continue
        if outcome == "history" and not path:
            continue
        if outcome == "kept" and (path, phrase) != (source, "="):
            failures.append(f"kept means the whole sentence in the same file: {where}")
            continue
        text = now_text(root, path) if path else None
        if text is None:
            failures.append(f"no file {path!r}: {where}")
            continue
        for part in [sentence] if phrase == "=" else phrase.split(" && "):
            if not norm(part) or norm(part) not in text:
                failures.append(f"phrase not in {path}: {part[:70]!r}: {where}")
        if outcome == "moved" and path not in (MAIN_FILE, source):
            if not any(names_file(now_text(root, f), path) for f in (MAIN_FILE, source)):
                failures.append(f"{MAIN_FILE} does not name {path}: {where}")
    for failure in failures:
        print("FAIL", failure)
    tally = ", ".join(f"{name} {counts[name]}" for name in sorted(counts))
    print(f"base {base[:12]}: {len(wanted)} old sentences, {tally}; {len(failures)} failures")
    return 1 if failures else 0


def section(folder: Path, source: str, heading: str, reason: str | None, target: str | None) -> int:
    if bool(reason and reason.strip()) == bool(target):
        raise Refused("give either --reason or --moved-to")
    if any(c in (reason or "") + (target or "") for c in "\t\n"):
        raise Refused("no tab or line break in a reason or a file name")
    table = folder / "rule-map.tsv"
    rows = drafted_rows(folder)
    level = len(heading) - len(heading.lstrip("#"))
    starts = [n for n, row in enumerate(rows) if row[0] == source and row[5] == norm(heading)]
    if not level or len(starts) != 1:
        raise Refused(f"{len(starts)} rows of {source} are the heading {heading!r}; it must be one")
    filled = 0
    for n in range(starts[0], len(rows)):
        head = re.match(r"(#+) ", rows[n][5])
        if rows[n][0] != source or (n > starts[0] and head and len(head[1]) <= level):
            break
        if rows[n][2] == "TODO":
            rows[n][2:5] = ["moved", target, "="] if target else ["history", "", norm(reason or "")]
            filled += 1
    table.write_text("".join("\t".join(row) + "\n" for row in [HEADER, *rows]), encoding="utf-8")
    print(f"{filled} rows filled in under {heading}")
    return 0


def history(folder: Path) -> int:
    last = None
    for source, number, outcome, path, phrase, sentence in drafted_rows(folder):
        if outcome in ("history", "shortened"):
            if (source, outcome, path, phrase) != last:
                print(f"\n{source} {outcome}: {path} {phrase}")
            print(f"  {number}: {sentence}")
            last = (source, outcome, path, phrase)
    return 0


def run(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Prove that no rule was lost unseen.")
    parser.add_argument("command", choices=("draft", "check", "section", "history"))
    parser.add_argument("folder", type=Path)
    parser.add_argument("heading", nargs="?", help="section only: the old heading, with its #")
    parser.add_argument("--main", help="the main line (default: origin/HEAD, else origin/main)")
    parser.add_argument("--base", help="draft only: the commit that holds the old text")
    parser.add_argument("--source", default=MAIN_FILE, help="section only: the old file")
    parser.add_argument("--reason", help="section only: why none of it is a rule here any more")
    parser.add_argument("--moved-to", help="section only: the file that holds it word for word")
    args = parser.parse_args(argv)
    try:
        if args.base is not None and args.command != "draft":
            raise Refused("--base belongs to draft; the other runs read <map dir>/base")
        root = Path(git("rev-parse", "--show-toplevel").strip())
        if args.command == "section":
            return section(args.folder, args.source, args.heading or "", args.reason, args.moved_to)
        if args.command == "history":
            return history(args.folder)
        main = main_line(root, args.main)
        if args.command == "draft":
            return draft(root, args.folder, main, args.base)
        return check(root, args.folder, main)
    except Refused as why:
        print(f"rule-map: REFUSED: {why}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(run())
