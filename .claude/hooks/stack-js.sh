# JavaScript and TypeScript with npm, pnpm, yarn or Bun. Sourced after lib-projects.sh; runs in the repository root.
# Every package.json is a project, except the members of a workspace, which are checked through its root.
_js_dirs() {
  local d roots=() r
  while IFS= read -r d; do
    for r in "${roots[@]}"; do [[ $r != . && $d != "$r"/* ]] || continue 2; done
    echo "$d"
    if [[ -f $d/pnpm-workspace.yaml ]] || jq -e '.workspaces' "$d/package.json" >/dev/null 2>&1; then roots+=("$d"); fi
  done < <(_dirs_with package.json)
}
_js_pm() { # directory
  local named; named=$(jq -r '.packageManager // empty | split("@")[0]' "$1/package.json" 2>/dev/null)
  if [[ $named =~ ^(npm|pnpm|yarn|bun)$ ]]; then echo "$named"
  elif [[ -f $1/bun.lock || -f $1/bun.lockb || -f $1/bunfig.toml ]]; then echo bun
  elif [[ -f $1/pnpm-lock.yaml ]]; then echo pnpm; elif [[ -f $1/yarn.lock ]]; then echo yarn; else echo npm; fi
}
_js_has() { jq -e --arg s "$1" '.scripts[$s]' package.json >/dev/null 2>&1; }
_js_needs_install() { jq -e '((.dependencies // {}) + (.devDependencies // {})) != {}' package.json >/dev/null 2>&1 && [[ ! -d node_modules ]]; }
_js_bun_tests() { [[ -n $(_files '*.test.ts' '*.test.tsx' '*.test.js' '*.test.jsx' '*.spec.ts' '*.spec.js' '*_test.ts' '*_test.js') ]]; }
# npm initialises "test" with a command that always fails; that is not a test suite.
_js_test_script() { _js_has test && ! jq -e '.scripts.test | test("no test specified")' package.json >/dev/null; }
stack_present() { [[ -n $(_js_dirs) ]]; }
_js_commands() {
  local pm s p; pm=$(_js_pm .); p=$(_in "$DIR")
  echo "- JS install (needed once in a new worktree): \`$p$pm install\`"
  for s in format lint typecheck check build test coverage; do
    if [[ $s == test ]] && ! _js_test_script; then
      if [[ $pm == bun ]]; then echo "- JS test: \`${p}bun test\` (coverage: \`--coverage\`)"; fi
    elif _js_has "$s"; then echo "- JS $s: \`$p$pm run $s\`"; fi
  done
}
stack_commands() { _js_dirs | _or_root | _each _js_commands; }
_js_missing() {
  local pm; pm=$(_js_pm .)
  _have "$pm" || { echo "JS checks in $DIR: $pm is not installed"; return 0; }
  _js_test_script || { [[ $pm == bun ]] && _js_bun_tests; } || echo "JS tests in $DIR: package.json has no \"test\" script"
}
stack_missing() { _js_dirs | _each _js_missing; }
stack_format() {
  [[ $1 =~ \.(js|jsx|ts|tsx|mjs|cjs|css|scss|html|vue|svelte)$ ]] || return 0
  local file d tool run=()
  file=$(readlink -f "$1")
  for tool in prettier biome; do
    d=$(_above "${file#"$PWD"/}" "node_modules/.bin/$tool") || continue
    # These tools are started by node; without it, Bun can run them.
    if ! _have node; then _have bun || return 0; run=(bun --bun); fi
    if [[ $tool == prettier ]]; then set -- --log-level warn --write --ignore-unknown "$file"; else set -- format --write "$file"; fi
    (cd "$d" && "${run[@]}" "node_modules/.bin/$tool" "$@"); return
  done
}
_js_check() {
  local pm s; pm=$(_js_pm .)
  _have "$pm" || return 0
  if _js_needs_install; then
    # Work elsewhere in the repository does not need this project's dependencies.
    [[ -n $(git status --porcelain -- .) ]] || return 0
    echo "node_modules is missing in this worktree: run '$pm install' in $DIR, then the checks."; return 1
  fi
  for s in lint typecheck check; do
    if _js_has "$s"; then CI=1 "$pm" run "$s" || return 1; fi
  done
  if _js_test_script; then CI=1 "$pm" run test
  elif [[ $pm == bun ]] && _js_bun_tests; then CI=1 bun test; fi
}
stack_check() { _js_dirs | _each _js_check; }
