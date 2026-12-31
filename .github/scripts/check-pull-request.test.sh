#!/usr/bin/env bash
# Tests both branch rule scripts in a small temporary repository.
set -uo pipefail

scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(mktemp -d)
cd "$repo" || exit 1
git init -q -b work .
git config user.name test
git config user.email test@example.com

commit() { git commit -q --allow-empty -m "$1" && git rev-parse HEAD; }
ref() { git update-ref "refs/remotes/origin/$1" "$2"; }

base=$(commit base)
for branch in main Dev Kamran Usman; do ref "$branch" "$base"; done
kamran=$(commit "Kamran's work")
ref story/kamran/01-a "$kamran"
git checkout -q --detach "$base"
usman=$(commit "Usman's work")
ref story/usman/01-b "$usman"
git checkout -q --detach "$kamran"
git merge -q --no-edit "$usman" >/dev/null 2>&1
mixed=$(git rev-parse HEAD)

errors=0
check() { # expected(pass|fail) base head commit [title] [body]
  local expected=$1 actual=fail
  BASE=$2 HEAD=$3 HEAD_SHA=$4 HEAD_REPO=${HEAD_REPO:-o/r} REPO=o/r \
    TITLE=${5-IMS-1 Title} BODY=${6-Text} \
    bash "$scripts/check-pull-request.sh" >out.log 2>&1 && actual=pass
  if [[ $actual != "$expected" ]]; then
    echo "WRONG: $3 -> $2 gave $actual, expected $expected"
    cat out.log
    errors=1
  fi
}

# Rule 1: a story goes only into its own developer's branch.
check pass Kamran story/kamran/01-a "$kamran"
check pass Usman story/usman/01-b "$usman"
check fail Usman story/kamran/01-a "$kamran"
check fail Kamran story/usman/01-b "$usman"
check fail Dev story/kamran/01-a "$kamran"
check fail main story/usman/01-b "$usman"
check fail Kamran feature "$base"

# Rule 2: stories of the two developers never mix, also not through a local merge.
check fail story/kamran/01-a story/usman/01-b "$usman"
check fail story/usman/01-b story/kamran/01-a "$kamran"
check fail story/kamran/02-c story/kamran/01-a "$kamran"
check pass story/kamran/01-a Kamran "$base"
check fail story/kamran/01-a Usman "$base"
check fail Kamran story/kamran/01-a "$mixed"
check fail Usman story/usman/01-b "$mixed"

# Rule 3: the personal branches never go into each other.
check fail Kamran Usman "$usman"
check fail Usman Kamran "$kamran"

# Rule 4: Dev takes only the personal branches, and main takes only Dev.
check pass Dev Kamran "$kamran"
check pass Dev Usman "$usman"
check fail Dev Kamran "$mixed"
check pass main Dev "$base"
check fail main Kamran "$kamran"
check pass Kamran Dev "$base" "Bring Kamran up to date"

# Title, description, forks and conflict markers.
check fail Dev Kamran "$kamran" "No key"
check fail Dev Kamran "$kamran" "XIMS-1 Title"
check fail Dev Kamran "$kamran" "IMS-1 Title" "  "
HEAD_REPO=other/r check fail Dev Kamran "$kamran"
printf '<<<<<<< HEAD\n' >conflict.txt && git add conflict.txt
check fail Dev Kamran "$kamran"
git rm -q -f conflict.txt

# Nothing may tell GitHub to skip the checks.
check fail Dev Kamran "$kamran" "IMS-1 Title [skip ci]"
check fail Dev Kamran "$kamran" "IMS-1 Title" "Done. [CI SKIP]"
check fail Dev Kamran "$kamran" "IMS-1 Title" "skip-checks: true"

# Work that has reached Dev is shared.
ref Dev "$usman"
check pass Kamran story/kamran/01-a "$mixed"

[[ $errors -eq 0 ]] && echo "All branch rule tests passed."
exit $errors
