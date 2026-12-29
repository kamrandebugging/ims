#!/usr/bin/env bash
# Checks one pull request against the branch rules in CLAUDE.md.
# Input: BASE, HEAD, HEAD_REPO, REPO, TITLE, BODY.
set -uo pipefail

failed=0
fail() {
  echo "::error::$1"
  failed=1
}

[[ "$HEAD_REPO" == "$REPO" ]] || fail "The source branch must be in this repository, not in a fork."

case "$BASE" in
  Dev)
    [[ "$HEAD" == "Usman" || "$HEAD" == "Kamran" ]] ||
      fail "Only Usman or Kamran can be merged into Dev. Merge the story branch into your personal branch first."
    [[ "$TITLE" =~ (^|[^A-Za-z0-9])IMS-[0-9]+([^0-9]|$) ]] ||
      fail "The title needs a Jira key, for example: IMS-34 Build the CI pipeline."
    ;;
  main)
    [[ "$HEAD" == "Dev" ]] || fail "Only Dev can be merged into main."
    ;;
  *)
    fail "Unexpected target branch: $BASE."
    ;;
esac

[[ "$BODY" =~ [^[:space:]] ]] || fail "The description is empty. List what was built and how it was tested."

git grep -nE '^(<<<<<<<|>>>>>>>) ' -- .
case $? in
  0) fail "Merge conflict markers were found in the files above." ;;
  1) ;;
  *) fail "The search for conflict markers did not run." ;;
esac

[[ $failed -eq 0 ]] && echo "All pull request rules passed."
exit $failed
