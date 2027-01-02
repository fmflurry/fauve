#!/usr/bin/env bash
# Build the five project integrations in isolation. Never run the per-user installers.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
revision=af4457893dd904b9b25928ee68415de87679cf19
repository=https://github.com/fmflurry/harness-manifesto.git
variant=monolith

for tool in git jq node rsync; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool" >&2; exit 1; }
done

# Resolve symlinks: macOS puts temporary folders under /var, a link to /private/var,
# and the upstream builders exit without output when run through a linked path.
work="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$work"' EXIT
source_dir="$work/source"
stage="$work/project"
mkdir -p "$stage"
git init -q "$source_dir"
git -C "$source_dir" fetch -q --depth=1 --no-tags "$repository" "$revision"
git -C "$source_dir" checkout -q --detach "$revision"

cd "$stage"
# The upstream local installer also generates Cursor files. Only publish the requested hosts.
bash "$source_dir/install.sh" --local --claude --opencode --yes --variant "$variant" >"$work/install.log" || {
  cat "$work/install.log" >&2
  exit 1
}
node "$source_dir/scripts/build-codex.mjs" --variant "$variant" --out .codex/harness-manifesto
node "$source_dir/scripts/build-vibe.mjs" --variant "$variant" --out .vibe
node "$source_dir/scripts/build-agy.mjs" --variant "$variant" --out .agents/plugins/fmflurry-harness

# The bundled CLIs reset PATH before running Git checks. Keep the Node directory
# selected at install time available on hosts using nvm or a managed runtime.
node_dir="$(node -p 'require("node:path").dirname(process.execPath)')"
for cli in .claude/scripts .opencode/scripts .codex/harness-manifesto/plugin/scripts .vibe/skills/autonomous/scripts; do
  for file in "$cli"/agent-harness/{agent-harness,lib}.sh; do
    while IFS= read -r line; do
      printf '%s\n' "$line"
      if [[ "$line" == '  PATH="/opt/homebrew/bin:'* ]]; then
        printf '  command -v node >/dev/null || PATH="$PATH":%q\n' "$node_dir"
      fi
    done < "$file" > "$work/cli.sh"
    cat "$work/cli.sh" > "$file"
  done
done

# Keep Claude's project hooks and denials without granting permissions or selecting a model.
jq '{hooks, permissions: {deny: .permissions.deny},
     env: (.env | {AGENT_HARNESS_PROJECT_HOOKS, CLAUDE_CODE_PLUGIN_DIRS})}' \
  .claude/settings.json > "$work/settings.json"
mv "$work/settings.json" .claude/settings.json
for dir in .claude .opencode; do
  jq --arg path "$root/$dir" '.assetRoot = $path | .sourceDirty = true' \
    "$dir/.harness-provenance.json" > "$work/provenance.json"
  mv "$work/provenance.json" "$dir/.harness-provenance.json"
done

# A project hook runs outside the plugin loader, which normally sets PLUGIN_ROOT.
plugin=.codex/harness-manifesto/plugin
jq --arg adapter "$root/$plugin/hooks/adapter.mjs" \
  '(.hooks[][] | .hooks[].command) = ("node " + ($adapter | @sh))' \
  "$plugin/hooks/hooks.json" > .codex/hooks.json

# Vibe discovers .vibe from the working directory. Keep its credentials in the user's home.
sed 's|${VIBE_HOME:-$HOME/.vibe}|.vibe|g' .vibe/AGENTS.md > "$work/vibe.md"
mv "$work/vibe.md" .vibe/AGENTS.md
jq -r '.[] | "[[mcp_servers]]", "name = \(.name | @json)", "transport = \(.transport | @json)",
  "command = \(.command | @json)", "args = \(.args | @json)", "[mcp_servers.env]",
  (.env | to_entries[] | "\(.key) = \(.value | @json)")' .vibe/mcp.json > .vibe/config.toml

# Check all collisions before copying. Keep local settings and unrelated skills intact.
paths=(.claude .opencode .codex .vibe .agents/skills .agents/plugins/fmflurry-harness)
for dir in .agents .agents/plugins "${paths[@]}"; do
  if [[ -L "$root/$dir" ]]; then
    echo "Refusing to install through symlink: $root/$dir" >&2
    exit 1
  fi
done
options=(-rclR --exclude='*.bak')
# Compare directly: the rsync shipped with macOS also lists files that do not exist yet.
conflicts="$(find "${paths[@]}" -name node_modules -prune -o -type f ! -name '*.bak' -print |
  while IFS= read -r file; do
    if [[ -e "$root/$file" || -L "$root/$file" ]] && ! cmp -s "$file" "$root/$file"; then
      printf '%s\n' "$file"
    fi
  done)"
if [[ -n "$conflicts" ]]; then
  printf 'Existing harness files differ. No changes made.\n%s\n' "$conflicts" >&2
  exit 1
fi
rsync "${options[@]}" --ignore-existing "${paths[@]}" "$root/"
printf 'Installed fmflurry/harness-manifesto (%s, %.12s) for Claude Code, OpenCode, Codex, Mistral Vibe and Antigravity.\n' "$variant" "$revision"
