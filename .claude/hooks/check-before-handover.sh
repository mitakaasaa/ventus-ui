#!/usr/bin/env bash
# SubagentStop for coders: lint and tests must pass before the work is handed over.
# Blocks once; if it still fails, the coder may stop and has to report it.
# With --missing it only lists the checks that cannot run here; hand-over.sh puts them into the PR.
set -uo pipefail
here=$(dirname "$(readlink -f "$0")")
source "$here/lib-projects.sh"
if [[ ${1:-} == --missing ]]; then
  root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
  for stack in "$here"/stack-*.sh; do (cd "$root" && source "$stack" && stack_missing); done
  exit 0
fi
input=$(cat)
[[ $(jq -r '.stop_hook_active // false' <<<"$input") == false ]] || exit 0
root=$(git -C "$(jq -r '.cwd' <<<"$input")" rev-parse --show-toplevel 2>/dev/null) || exit 0
[[ -n $(git -C "$root" status --porcelain) ]] || exit 0
# The stacks do not depend on each other, so they run at the same time.
logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
stacks=("$here"/stack-*.sh) pids=() failed=""
for i in "${!stacks[@]}"; do
  (cd "$root" && source "${stacks[i]}" && stack_check) >"$logs/$i" 2>&1 </dev/null & pids+=($!)
done
for i in "${!stacks[@]}"; do wait "${pids[i]}" || failed+="$(tail -n 60 "$logs/$i")"$'\n'; done
[[ -z $failed ]] && exit 0
printf 'Lint or tests fail in %s. Fix this, or report it if you did not cause it:\n%s' "$root" "$failed" >&2
exit 2
