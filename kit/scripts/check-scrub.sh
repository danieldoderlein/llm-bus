#!/usr/bin/env bash
# Scrub check: fails if the kit contains anything that should not ship in a public repository -
# internal names, people's names, machine paths, internal numbering (decision, ruling, task and open-item
# ids), em dashes, or emoji.
#
#   - Words, paths, em dash and emoji apply to every file.
#   - The numbering patterns apply to every file except kit/genesis/*.md: the protocols use "ruling",
#     "decision", "open item" as their own vocabulary.
#   - In code files (.cjs, .mjs, .js, .py, .sh) consecutive comment lines are also scanned joined into one line,
#     so a name or id split over a line break is still caught.
#   - The owner's llm-bus URL is allowed.
#
#   scripts/check-scrub.sh [DIR]     scan DIR (default: kit/, the published kit; the engine under src/, test/ and docs/ is not scanned); exit 1 on any hit
#   scripts/check-scrub.sh --self-test
#                                    plant a banned term, an em dash and an internal id in a temp
#                                    dir and prove the check fails on each, then prove a clean dir
#                                    passes (a check that cannot fail is not a check)
#
# The banned names are stored ROT13-encoded below so that this file does not itself contain them. This
# file is excluded from its own scan because its patterns necessarily spell out what they match.
set -euo pipefail

tmp=""
rot13() { printf '%s' "$1" | tr 'A-Za-z' 'N-ZA-Mn-za-m'; }

# Whole words, case-insensitive.
WORDS_ENC="gbaforet bqvan urezrf lbyb vafreganzr qeq vzrb gnoyrm xinq onyyqbz evpxebyyre cnhy pnevan zvagre fpnyrubhfr baav znvtb pnaba"
# Substrings, case-insensitive.
SUBSTR_ENC="qnavry qvfcngpure-gbaforet qeq-eha yyz-ohf-pybhq ncc.yyz-ohf.pbz/nqzva baara cnhybaara"
# Plain substrings (paths).
SUBSTR_PLAIN="/opt/ /Users/ ~/Projects"
# Structural patterns (extended regex, case-insensitive): internal numbering and governance internals.
PATTERNS=(
  'decisions? #?[0-9]{2,}'
  'decision[- ]0[0-9]{2}'
  'ruling[ -]?[0-9]{4}'
  '\bruling\b'
  'bus #?[0-9]{3,}'
  'tasks? #?[0-9]{3,}'
  '(^|[^A-Za-z0-9&])#[0-9]{2,}'
  '\bOI[ -]?[0-9]+\b'
  'open[- ]items?'
  'Genesis (Protocol )?v[0-9]'
)
# The only places a banned substring may legitimately appear (stripped before scanning).
ALLOW_SED=(
  -e 's/(c) 2026 DRD AS//g'
  -e 's#github\.com/[A-Za-z]*/genesis-protocol##g'
)
# The owner's llm-bus URL (but not llm-bus-cloud): extended regex, so a second pass.
ALLOW_URL_ERE='s#github\.com/danieldoderlein/llm-bus([^-A-Za-z0-9]|$)#\1#g'

# Join consecutive comment lines (//, /*, *) of a code file into one line each, so a name or an id split
# over a line break is matched. Non-comment lines pass through unchanged.
join_comments() {
  awk -v hash="$1" '
    { line = $0
      if (match(line, hash ? "^[ \t]*#+[ \t]*" : "^[ \t]*([/][/]+|[/][*]+|[*]+[/]?)[ \t]*")) {
        body = substr(line, RLENGTH + 1)
        buf = (buf == "" ? body : buf " " body)
        next
      }
      if (buf != "") { print buf; buf = "" }
      print line
    }
    END { if (buf != "") print buf }'
}

# check_text <label> <text> <structural 0|1>: sets the global `fail` on any hit.
check_text() {
  local label="$1" text="$2" structural="$3" w out
  for w in $WORDS_ENC; do
    if out="$(printf '%s\n' "$text" | grep -n -w -i -F -- "$(rot13 "$w")" || true)" && [ -n "$out" ]; then
      printf 'SCRUB HIT (banned word) %s:\n%s\n' "$label" "$out" >&2; fail=1
    fi
  done
  for w in $SUBSTR_ENC; do
    if out="$(printf '%s\n' "$text" | grep -n -i -F -- "$(rot13 "$w")" || true)" && [ -n "$out" ]; then
      printf 'SCRUB HIT (banned term) %s:\n%s\n' "$label" "$out" >&2; fail=1
    fi
  done
  for w in $SUBSTR_PLAIN; do
    if out="$(printf '%s\n' "$text" | grep -n -F -- "$w" || true)" && [ -n "$out" ]; then
      printf 'SCRUB HIT (machine path) %s:\n%s\n' "$label" "$out" >&2; fail=1
    fi
  done
  if [ "$structural" = 1 ]; then
    for w in "${PATTERNS[@]}"; do
      if out="$(printf '%s\n' "$text" | grep -n -i -E -- "$w" || true)" && [ -n "$out" ]; then
        printf 'SCRUB HIT (internal numbering or governance term /%s/) %s:\n%s\n' "$w" "$label" "$out" >&2; fail=1
      fi
    done
  fi
}

fail=0
scan() {
  local dir="$1" file out files text structural
  fail=0
  files="$(cd "$dir" && find . -type f ! -path './.git/*' ! -path './.review/*' ! -path './node_modules/*' ! -path './scripts/check-scrub.sh' | sort)"
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    # Binary files are not text-scanned.
    if ! grep -Iq . "$dir/$file" 2>/dev/null; then continue; fi
    text="$(sed "${ALLOW_SED[@]}" "$dir/$file" | sed -E "$ALLOW_URL_ERE")"
    structural=1
    case "$file" in ./genesis/*.md) structural=0 ;; esac
    check_text "$file" "$text" "$structural"
    case "$file" in
      *.cjs|*.mjs|*.js)
        check_text "$file (comment lines joined)" "$(printf '%s\n' "$text" | join_comments 0)" "$structural" ;;
      *.py|*.sh)
        check_text "$file (comment lines joined)" "$(printf '%s\n' "$text" | join_comments 1)" "$structural" ;;
    esac
    # Em dash (U+2014) and emoji: byte-level, so no locale or PCRE support is needed.
    if out="$(LC_ALL=C grep -n -E $'\xe2\x80\x94' "$dir/$file" || true)" && [ -n "$out" ]; then
      printf 'SCRUB HIT (em dash) %s:\n%s\n' "$file" "$out" >&2; fail=1
    fi
    if out="$(LC_ALL=C grep -n -E $'\xf0\x9f|\xe2\x9c[\x80-\xbf]|\xe2\x9d[\x80-\xbf]|\xe2\x9a[\xa0-\xbf]|\xe2\xad\x90' "$dir/$file" || true)" && [ -n "$out" ]; then
      printf 'SCRUB HIT (emoji) %s:\n%s\n' "$file" "$out" >&2; fail=1
    fi
  done <<<"$files"
  return "$fail"
}

self_test() {
  local rc=0 term case_name
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  mkdir -p "$tmp/genesis"
  printf 'A clean file about task boards.\n' >"$tmp/clean.md"
  if ! scan "$tmp" 2>/dev/null; then
    echo "SELF-TEST FAILED: a clean directory was rejected" >&2; return 1
  fi
  echo "self-test: clean directory passes"
  term="$(rot13 "gbaforet")"
  for case_name in word dash id path name split split-py split-sh owner-url clone-of-cloud genesis-vocab genesis-word emoji; do
    rm -rf "$tmp"/planted.* "$tmp"/genesis/*
    expect_fail=1
    case "$case_name" in
      word) printf 'built on the %s machine\n' "$term" >"$tmp/planted.md" ;;
      dash) printf 'a thought %s another\n' $'\xe2\x80\x94' >"$tmp/planted.md" ;;
      id) printf 'see Decision 123 for why\n' >"$tmp/planted.md" ;;
      path) printf 'cd /Users/someone/code\n' >"$tmp/planted.md" ;;
      name) printf '// the coupling %s wanted to avoid\n' "$(rot13 "cnhy")" >"$tmp/planted.cjs" ;;
      split) printf '// rather than CLEAR. Decision\n// 025: an unparseable file\n' >"$tmp/planted.cjs" ;;
      split-py) printf '# rather than CLEAR. Decision\n# 025: an unparseable file\n' >"$tmp/planted.py" ;;
      split-sh) printf '  # rather than CLEAR. Decision\n  # 025: an unparseable file\n' >"$tmp/planted.sh" ;;
      owner-url) printf 'git clone https://github.com/danieldoderlein/llm-bus ~/llm-bus\n' >"$tmp/planted.md"; expect_fail=0 ;;
      clone-of-cloud) printf 'see https://github.com/danieldoderlein/llm-bus-cloud\n' >"$tmp/planted.md" ;;
      genesis-vocab) printf 'a ruling and an open item, Decision 051\n' >"$tmp/genesis/x.md"; expect_fail=0 ;;
      genesis-word) printf 'built on the %s machine\n' "$term" >"$tmp/genesis/x.md" ;;
      emoji) printf 'done %s\n' $'\xf0\x9f\x98\x80' >"$tmp/planted.md" ;;
    esac
    if scan "$tmp" 2>/dev/null; then
      if [ "$expect_fail" = 1 ]; then
        echo "SELF-TEST FAILED: planted $case_name was not caught" >&2; rc=1
      else
        echo "self-test: $case_name passes, as intended"
      fi
    else
      if [ "$expect_fail" = 1 ]; then
        echo "self-test: planted $case_name is caught"
      else
        echo "SELF-TEST FAILED: $case_name was rejected" >&2; rc=1
      fi
    fi
  done
  return "$rc"
}

case "${1:-}" in
  --self-test) self_test; exit $? ;;
  -h|--help) sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
esac

ROOT="${1:-$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
if scan "$ROOT"; then
  echo "scrub check: clean ($ROOT)"
else
  echo "scrub check: FAILED" >&2
  exit 1
fi
