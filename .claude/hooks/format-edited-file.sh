#!/usr/bin/env bash
# PostToolUse: formats the file that was just written. Reports only syntax errors.
set -uo pipefail
here=$(dirname "$(readlink -f "$0")")
file=$(jq -r '.tool_input.file_path // empty')
[[ -f $file ]] || exit 0
# Agents work in worktrees, so the root is the one of the edited file, not of the session.
root=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || exit 0
source "$here/lib-projects.sh"
for stack in "$here"/stack-*.sh; do
  if ! out=$(cd "$root" && source "$stack" && stack_format "$file" 2>&1); then
    printf 'Formatting %s failed:\n%s\n' "$file" "$(tail -n 20 <<<"$out")" >&2
    exit 2
  fi
done
