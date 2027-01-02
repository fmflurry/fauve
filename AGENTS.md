# Fauve

This project uses [Harness Manifesto](https://github.com/fmflurry/harness-manifesto) in Monolith mode. Work in the current session, load the relevant skills as needed and verify the result before handing it back.

Run `pnpm harness:install` from the repository root to prepare a fresh checkout. [Setup and prerequisites](docs/reference.md#agent-tooling) cover all five clients.

- **Claude Code** loads the local rules and commands from `.claude/`.
- **OpenCode** loads the local configuration from `.opencode/`.
- **Codex** discovers `.agents/skills/`. Use `.codex/harness-manifesto/plugin/library/index.md` for the playbooks and `.codex/harness-manifesto/plugin/bin/agent-harness` for CLI commands.
- **Mistral Vibe** should read `.vibe/AGENTS.md` for the local rules and use the bundled Vibe wrapper.
- **Antigravity** loads `.agents/plugins/fmflurry-harness/`. Start with `rules/monolith.md` in that plugin.

Fauve uses pnpm. Run checks for the packages you changed and report any checks you could not run. See the [verification commands](docs/reference.md#checks) and the [version rules for pull requests](docs/reference.md#versions).

Before opening a pull request, run `agent-harness local-ci run` on the clean final commit. This runs `pnpm ci:local` and records the result for that commit. Check it with `agent-harness local-ci status`. The GitHub `ci` workflow is available by manual dispatch.

## Desktop releases

Unless the user specifies another channel, a release request means publishing **Fauve Client** for Windows x64, universal macOS and Linux x64, including the signed in-app update.

1. Fetch `origin/master` and use its latest commit in a clean checkout. Run `node scripts/version.mjs check` there and push `client-vX.Y.Z` at that commit using the checked version. If the tag exists, inspect its workflow and release before proceeding. Never move a published tag.
2. Follow [client-release](.github/workflows/client-release.yml) through both `publish` and `promote`. Promotion must update the signed `scripts/client-update.txt` and both `scripts/install.sh` and `scripts/install.ps1` together on `master`. If it fails, follow the [recovery instructions](docs/reference.md#standalone-client-releases). Never hand-edit the signed feed.
3. Verify the five published assets with `node scripts/client-feed.mjs verify <download-directory>`. Confirm the [live feed read by the app](https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/client-update.txt) matches the signed release file byte for byte and both installers reference the new tag. Run `node --test scripts/client-feed.test.mjs` on updated `master` before reporting success.
