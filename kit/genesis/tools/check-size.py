#!/usr/bin/env python3
"""The size of a project's instruction files, in bytes. Part of a project's verify.

    python3 scripts/check-size.py --warn 24000 --fail 32000 --rules 8000

CLAUDE.md warns above --warn and fails above --fail; the files under .claude/rules/ fail above
--rules together. Raising a limit is a decision.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check the size of the instruction files.")
    parser.add_argument("--warn", type=int, required=True)
    parser.add_argument("--fail", type=int, required=True)
    parser.add_argument("--rules", type=int, required=True)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args(argv)
    try:
        size = len((args.root / "CLAUDE.md").read_bytes())
        rules = sum(
            len(path.read_bytes()) for path in (args.root / ".claude" / "rules").glob("**/*.md")
        )
    except OSError as why:
        print(f"check-size: FAIL: {type(why).__name__}: {why}")
        return 1
    print(f"check-size: CLAUDE.md {size} bytes (warn {args.warn}, fail {args.fail}), ", end="")
    print(f"rules files {rules} (fail {args.rules})")
    if size == 0:
        print("check-size: FAIL: CLAUDE.md is empty")
    if size > args.fail:
        print("check-size: FAIL: CLAUDE.md is over its limit")
    elif size > args.warn:
        print("check-size: WARN: CLAUDE.md is near its limit")
    if rules > args.rules:
        print("check-size: FAIL: the rules files are over their limit")
    return 1 if size == 0 or size > args.fail or rules > args.rules else 0


if __name__ == "__main__":
    sys.exit(main())
