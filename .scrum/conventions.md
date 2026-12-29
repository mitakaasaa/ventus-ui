# Project conventions

## Commands
- Install, also in every new worktree: `bun install`. Use Bun for everything: `bun run <script>`, `bunx --bun`. Node.js and npm are not installed and must not be needed. This replaces `npm install` in CLAUDE.md.
- The only lock file is `bun.lock`.

## Rules
- Priorities, in this order: correct data, smoothness and low load on the user's computer, ease of use, look.
- The backend ventus-meteo (https://ventus-meteo.duckdns.org) is live and allows 60 requests a minute for the whole address, shared by all agents. Tests never call it and never call the tile server: they use saved answers. For looking something up, send single requests. Never read the whole network in a loop.
- The browser talks only to our server and to OpenFreeMap, never to ventus-meteo.
- Its source is in `/home/mitakaasaa/Projects/ventus-meteo`: read it to learn how the data is meant (`docs/guide/`, `docs/reference/`), never change it.
- A missing value is missing: never shown as 0, never guessed.
- Every text that a user sees exists in English and Russian.
- A new runtime dependency beyond those named in the plan needs a reason in the pull request, with its compressed size.
- Nothing is animated or drawn while the user does nothing and no data arrives.
- Frames per second in a headless browser say nothing: speed is measured by the user on the reference computer. Never report such numbers as proof.
- Only Firefox is installed. Do not install system packages; ask through the product owner.
