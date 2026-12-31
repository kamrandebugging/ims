#!/usr/bin/env bash
# Checks one pull request against the branch rules in CLAUDE.md.
# Input: BASE, HEAD, HEAD_SHA, HEAD_REPO, REPO, TITLE, BODY.
set -uo pipefail

failed=0
fail() {
  echo "::error::$1"
  failed=1
}

here=$(dirname "${BASH_SOURCE[0]}")

[[ "$HEAD_REPO" == "$REPO" ]] || fail "The source branch must be in this repository, not in a fork."

needs_key=1
case "$BASE" in
  Dev)
    [[ "$HEAD" == "Usman" || "$HEAD" == "Kamran" ]] ||
      fail "Only Usman or Kamran can be merged into Dev. Merge the story branch into your personal branch first."
    ;;
  main)
    needs_key=0
    [[ "$HEAD" == "Dev" ]] || fail "Only Dev can be merged into main."
    ;;
  Kamran | Usman)
    # Dev is allowed, because it brings the personal branch up to date.
    [[ "$HEAD" == "Dev" ]] && needs_key=0
    [[ "$HEAD" == "Dev" || "$HEAD" == "story/${BASE,,}/"* ]] ||
      fail "Only Dev and story/${BASE,,}/ branches can be merged into $BASE."
    ;;
  story/kamran/* | story/usman/*)
    needs_key=0
    owner=$([[ "$BASE" == story/kamran/* ]] && echo Kamran || echo Usman)
    [[ "$HEAD" == "$owner" ]] || fail "Only $owner can be merged into $BASE."
    ;;
  *)
    fail "Unexpected target branch: $BASE."
    ;;
esac

if [[ $needs_key -eq 1 && ! "$TITLE" =~ (^|[^A-Za-z0-9])IMS-[0-9]+([^0-9]|$) ]]; then
  fail "The title needs a Jira key, for example: IMS-34 Build the CI pipeline."
fi

[[ "$BODY" =~ [^[:space:]] ]] || fail "The description is empty. List what was built and how it was tested."

# The title and description can end up in the merge commit message, where one of these
# would make GitHub skip every check after the merge.
if grep -qiE '\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|skip-checks: *true' \
  <<<"$TITLE"$'\n'"$BODY"; then
  fail "Remove the text that tells GitHub to skip checks from the title and description."
fi

bash "$here/check-branch-owner.sh" "$HEAD" "$HEAD_SHA" || failed=1

git grep -nE '^(<<<<<<<|>>>>>>>) ' -- .
case $? in
  0) fail "Merge conflict markers were found in the files above." ;;
  1) ;;
  *) fail "The search for conflict markers did not run." ;;
esac

[[ $failed -eq 0 ]] && echo "All pull request rules passed."
exit $failed
