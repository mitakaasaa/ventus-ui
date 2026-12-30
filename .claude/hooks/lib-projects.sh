# Helpers for the stack-*.sh files. Sourced by the hooks and by init-project; paths are relative to the repository root.
# Finds the directories a stack lives in, so that backend/ + web/ is checked like a project in the root.

_have() { command -v "$1" >/dev/null 2>&1; }

# Tracked and new files matching the pathspecs, without vendored code and test data.
_files() {
  git ls-files --cached --others --exclude-standard -- "$@" |
    grep -vE '(^|/)(node_modules|vendor|third_party|testdata|fixtures|target|build|dist|\.venv)/' || true
}

# Directories that contain one of the named files.
_dirs_with() {
  local n specs=()
  for n in "$@"; do specs+=("$n" "**/$n"); done
  _files "${specs[@]}" | while IFS= read -r n; do [[ ! -f $n ]] || dirname "$n"; done | sort -u
}

# Keeps only the outermost directories: members of a workspace are checked through its root.
_outermost() {
  local d keep=() k
  while IFS= read -r d; do
    for k in "${keep[@]}"; do [[ $k != . && $d != "$k"/* ]] || continue 2; done
    keep+=("$d")
  done
  [[ ${#keep[@]} -eq 0 ]] || printf '%s\n' "${keep[@]}"
}

# The directories on stdin, or the root if there are none: commands for a stack that is only planned so far.
_or_root() { local all; all=$(cat); echo "${all:-.}"; }

# Prefix for a documented command: nothing in the root, "cd dir && " elsewhere.
_in() { [[ $1 == . ]] || printf 'cd %s && ' "$1"; }

# Runs a function for each directory on stdin, inside that directory. Fails if one fails, but runs them all.
_each() {
  local d rc=0 dirs
  mapfile -t dirs
  for d in "${dirs[@]}"; do
    (cd "$d" && DIR=$d "$@") || { rc=1; echo "failed in: $d"; }
  done
  return $rc
}

# Nearest directory at or above a file that contains the given path.
_above() { # file path
  local d; d=$(dirname "$1")
  while :; do
    [[ ! -e $d/$2 ]] || { echo "$d"; return 0; }
    [[ $d != . && $d != / ]] || return 1
    d=$(dirname "$d")
  done
}
