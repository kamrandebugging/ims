#!/usr/bin/env bash
# Fails when a developer's branch holds commits from the other developer that
# have not come through Dev.
# Usage: check-branch-owner.sh <branch name> <commit>
# Needs the full history and every remote branch.
set -euo pipefail

branch=$1
commit=$2

case "$branch" in
  Kamran | story/kamran/*) other=Usman other_stories=story/usman ;;
  Usman | story/usman/*) other=Kamran other_stories=story/kamran ;;
  *)
    echo "$branch belongs to no developer. Nothing to check."
    exit 0
    ;;
esac

# Commits that are already in Dev or main are shared, so both developers may have them.
new_commits() {
  git rev-list "$@" --not refs/remotes/origin/Dev refs/remotes/origin/main | sort
}

mapfile -t theirs < <(git for-each-ref --format='%(refname)' \
  "refs/remotes/origin/$other" "refs/remotes/origin/$other_stories/")
[[ ${#theirs[@]} -gt 0 ]] || exit 0

foreign=$(comm -12 <(new_commits "$commit") <(new_commits "${theirs[@]}"))
if [[ -n "$foreign" ]]; then
  echo "::error::$branch holds commits from $other's branches. Code is shared only through Dev."
  while read -r sha; do git log -1 --format='  %h %s' "$sha"; done <<<"$foreign"
  exit 1
fi
echo "$branch holds no commits from $other's branches."
