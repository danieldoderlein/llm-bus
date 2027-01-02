#!/usr/bin/env python3
"""Print the rules of a deny floor that a settings file does not have.

    python3 check-deny.py <deny-floor.txt> [.claude/settings.json]

One missing rule per line, ready to paste as JSON; the exit code is 1 when any is missing, 2 when a
file cannot be read. `Bash(x:*)` and `Bash(x *)` are one rule in two spellings, and `Bash(x*)`
covers both, because it also matches what follows without a space.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def shape(rule: str) -> tuple[str, str]:
    """(the rule without its last wildcard, how it ends)."""
    if not (rule.startswith("Bash(") and rule.endswith(")")):
        return rule, "exact"
    body = rule[5:-1]
    for end in (":*", " *"):
        if body.endswith(end):
            return body[: -len(end)], "word"
    return (body[:-1], "open") if body.endswith("*") else (body, "exact")


def missing(floor: list[str], deny: list[str]) -> list[str]:
    have = {shape(rule) for rule in deny}
    return [
        rule for rule in floor if shape(rule) not in have and (shape(rule)[0], "open") not in have
    ]


def main(argv: list[str]) -> int:
    if not 1 <= len(argv) <= 2:
        print(__doc__, file=sys.stderr)
        return 2
    settings = Path(argv[1] if len(argv) == 2 else ".claude/settings.json")
    try:
        floor = [line.strip() for line in Path(argv[0]).read_text().splitlines() if line.strip()]
        deny = json.loads(settings.read_text(encoding="utf-8"))["permissions"]["deny"]
        if not floor or not all(isinstance(rule, str) for rule in deny):
            raise ValueError("an empty floor, or a deny rule that is not text")
    except (OSError, ValueError, KeyError, TypeError) as why:
        print(f"check-deny: FAIL: {type(why).__name__}: {why}", file=sys.stderr)
        return 2
    gone = missing(floor, deny)
    for rule in gone:
        print(f"      {json.dumps(rule)},")
    print(f"check-deny: {len(floor)} rules, {len(gone)} missing", file=sys.stderr)
    return 1 if gone else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
