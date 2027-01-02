#!/usr/bin/env python3
"""Every role file in .claude/agents/ names its model and its effort. Part of a project's verify.

    python3 scripts/check-agents.py [--agents-md SHA256]

With --agents-md the fixed AGENTS.md at the root must have that SHA-256 (only for a project that
commits the file: Genesis claude-code v1.17, Phase 0 section 8).
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from pathlib import Path

KEYS = ("model", "effort")


def problems(root: Path, agents_md: str | None = None) -> list[str]:
    found = []
    files = sorted((root / ".claude" / "agents").glob("**/*.md"))
    if not files:
        found.append("no role file under .claude/agents/")
    for path in files:
        name = path.relative_to(root)
        head = re.match(r"---\n(.*?)\n---(?:\n|$)", path.read_text(encoding="utf-8"), re.DOTALL)
        if not head:
            found.append(f"{name} has no frontmatter")
            continue
        for key in KEYS:
            if not re.search(rf"^{key}:[ \t]*[^\s#]", head.group(1), re.MULTILINE):
                found.append(f"{name} has no {key}")
    if agents_md is not None:
        target = root / "AGENTS.md"
        if not re.fullmatch(r"[0-9a-f]{64}", agents_md):
            found.append("--agents-md is not a SHA-256")
        elif not target.is_file():
            found.append("AGENTS.md is missing")
        elif hashlib.sha256(target.read_bytes()).hexdigest() != agents_md:
            found.append("AGENTS.md differs from the fixed text")
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check the role files.")
    parser.add_argument("--agents-md")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args(argv)
    found = problems(args.root, args.agents_md)
    for problem in found:
        print(f"check-agents: FAIL: {problem}")
    if not found:
        print("check-agents: ok")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
