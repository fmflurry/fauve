# Fauve

This project uses [Harness Manifesto](https://github.com/fmflurry/harness-manifesto) in Monolith mode. Work in the current session, load the relevant skills as needed and verify the result before handing it back.

Run `pnpm harness:install` from the repository root to prepare a fresh checkout. [Setup and prerequisites](docs/reference.md#agent-tooling) cover all five clients.

- **Claude Code** loads the local rules and commands from `.claude/`.
- **OpenCode** loads the local configuration from `.opencode/`.
- **Codex** discovers `.agents/skills/`. Use `.codex/harness-manifesto/plugin/library/index.md` for the playbooks and `.codex/harness-manifesto/plugin/bin/agent-harness` for CLI commands.
- **Mistral Vibe** should read `.vibe/AGENTS.md` for the local rules and use the bundled Vibe wrapper.
- **Antigravity** loads `.agents/plugins/fmflurry-harness/`. Start with `rules/monolith.md` in that plugin.

Fauve uses pnpm. Run checks for the packages you changed and report any checks you could not run. See the [verification commands](docs/reference.md#checks) and the [version rules for pull requests](docs/reference.md#versions).
