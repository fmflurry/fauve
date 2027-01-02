#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && "$(node -p 'process.versions.node.split(".")[0]')" != "$(<.nvmrc)" ]]; then
  source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use
  nvm use
fi
if [[ "$OSTYPE" == darwin* ]]; then
  caffeinate -i -w "$$" &
fi
export CI=true
export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-3}"
pnpm install --frozen-lockfile
if [[ ! -x .codex/harness-manifesto/plugin/bin/agent-harness ]]; then
  pnpm harness:install
fi
pnpm harness:eval
pnpm --filter @fauve/gateway exec patchright install chromium
pnpm --filter @fauve/desktop exec playwright install chromium webkit

pnpm version:check
pnpm format:check
pnpm lint
pnpm audit --prod --audit-level=high
pnpm typecheck
pnpm build
pnpm test
pnpm --filter @fauve/desktop e2e
pnpm --filter @fauve/browser-extension e2e
cargo clippy --manifest-path crates/supervisor/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path crates/supervisor/Cargo.toml --locked
