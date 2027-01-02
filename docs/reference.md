# Fauve reference

The detailed setup and configuration guide. For the overview and the quick start, see the [README](../README.md). Environment variables keep their historical `FAUVE_` prefix.

The desktop app runs in two modes. Host mode is the computer, where the gateway and its SQLite database live. Client mode is another computer, such as a laptop. It opens the same Angular UI and points it at the host over a home network, a VPN, or Tailscale. Settings stay in the host database. The laptop stores the gateway URL and, when the gateway is not on loopback, a shared token.

## Architecture

The monorepo is a pnpm workspace.

- `apps/desktop` is the Tauri 2 shell around an Angular UI. The proven chat path is the Angular app in a browser. The native window is `apps/desktop/src-tauri` and checks with Rust 1.90 or newer.
- `apps/gateway` is the TypeScript process that stores golems, messages, and approvals, and calls the model provider.
- `apps/cli` is `fauve`, the command that starts a golem run from a script through the gateway's loopback API.
- `apps/mobile` is the Expo / React Native client. It can list golems, redeem a pairing code, approve an action, and claim local commands.
- `packages/shared` is the protocol: bot, message, and approval shapes, and the server-sent event codec.
- `crates/supervisor` is the Rust state machine that spawns, health-checks, and stops the gateway. It has no WebKit dependency.

A chat turn is HTTP plus server-sent events, typed by `packages/shared/src/protocol.ts:3`. The desktop facade is `apps/desktop/src/app/modules/bots/application/facades/bots.facade.ts:14`. The gateway turn is `apps/gateway/src/chat-turn.ts`.

The model sits behind `ModelProvider` (`apps/gateway/src/echo-provider.ts:16`). With `FAUVE_PROVIDER` unset, the gateway answers with the Claude Code CLI when `claude` is on its `PATH`, and otherwise echoes the latest user message in short slices, so the app still runs with no API key and no paid service. Set `FAUVE_PROVIDER=echo` to keep the echo. While a golem works, the chat shows what it is doing (`Thinking`, or an agent's tool title) and then streams its reply. Set `FAUVE_PROVIDER=ollama` to call a local Ollama server at `http://127.0.0.1:11434` with no API key. Set `FAUVE_PROVIDER=claude` to answer with the Claude Code CLI already signed in on the host. It runs `claude -p` with tools, MCP servers, user hooks, and skills turned off, so it can only talk. Actions still go through `/do` and the approval gate. `FAUVE_CLAUDE_MODEL` defaults to `sonnet`, and `FAUVE_CLAUDE_EFFORT` is optional. Set `FAUVE_PROVIDER=acp` and `FAUVE_ACP_COMMAND` to drive a coding agent over the Agent Client Protocol, such as `claude-agent-acp`. The agent works in a private folder per golem under `FAUVE_ACP_ROOT` (default outside the home folder, so Claude Code never reads the owner's `~/.claude/CLAUDE.md`), outside any git work tree, and each tool permission it asks for goes through the approval gate. Each golem can also pick an ACP agent installed on the host in its Golem settings, whatever `FAUVE_PROVIDER` says. The catalog holds Claude Code through `claude-agent-acp` (`npm install -g @agentclientprotocol/claude-agent-acp`) and Codex through `codex-acp` (`npm install -g @agentclientprotocol/codex-acp`). Codex uses a ChatGPT subscription: run `npx @openai/codex login` once on the host, and no API key is stored in Fauve. Mistral Vibe runs through its own ACP server, `vibe-acp` (`uv tool install --python 3.14 mistral-vibe`). Settings › This server › Agents installs any of them on the host with one click: npm packages with `npm install -g`, uv tools with `uv tool install`, and uv itself first when the host has none (Homebrew, else Astral's installer); the gateway also looks for agents in `~/.local/bin` and uv's tool folder, which a launchd PATH leaves out. For Vibe, sign it in from the Providers popover (a Mistral page, no code), from Sign in under a golem's model list when it says Vibe is not signed in, or with `vibe --setup` on the host, and its key stays in Vibe's own store. The gateway finds them on its own `PATH` and lists them at `GET /v1/agents`. Each starts in its ask-before-acting mode, so edits, commands, and fetches reach the approval gate. Set `FAUVE_PROVIDER=openai` and supply `OPENAI_BASE_URL` plus `OPENAI_API_KEY` when you want an OpenAI-compatible endpoint. Those values come from the environment only.

To connect **Grok**, open **Settings › This server › Agents › Connect your agents**. Install Grok, select **Sign in**, open the xAI page and confirm the displayed code. Return to Fauve and select **Finish**. The gateway installs `@xai-official/grok` with npm and runs [`grok agent stdio`](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/15-agent-mode.md). It checks the account by opening an ACP session without sending a prompt. Fauve shows the connection status without a quota meter.

Grok keeps its [device sign-in](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/02-authentication.md) in `_grok/.grok` under the gateway’s ACP root, separate from your shell’s profile. A separate Coder machine needs its own sign-in. Update paired clients before making Grok the server default. Older clients may reject server settings that name Grok as the default.

If a Claude model is missing, choose **Update** next to Claude Code in Settings on the connected gateway. This updates both the adapter and a private copy of Claude Code under `~/.fauve/claude-code`. Your shell’s `claude` installation stays separate. If the gateway sets `CLAUDE_CODE_EXECUTABLE`, update that binary directly. The picker lists only models offered by the signed-in account.

A golem can also be asked to write a workspace file, a shared file, memory, or a skill, to call a host MCP tool, to drive a browser, or to post `send_message` into its own chat. With **Autonomous** on, the gateway approves eligible actions automatically. Actions that require the owner’s approval still pause. Host MCP is a list. `FAUVE_MCP_COMMAND` and `FAUVE_MCP_ARGS` still start the one local stdio server (its name defaults to `local`). `FAUVE_MCP_SERVERS` adds more, including Streamable HTTP on the tailnet, for example `http://pi.tailnet.ts.net:8080/mcp`, or on a network listed in `FAUVE_PRIVATE_NETWORKS`, for example `http://192.168.1.50:8080/mcp`. Off the tailnet, a server that takes a token needs an `https` address, so the token never crosses the network in clear text. A token, when a server needs one, is the value of an `FAUVE_MCP_TOKEN_*` variable in the gateway's environment. It is never stored. Settings › This server can add an HTTP server without a restart. A stdio command stays in the environment. Tools are named `server.tool`, and a bare name still works when only one server is configured. The sidebar shows a status dot for each server. The browser goes through one driver interface. The local driver is Playwright, with one Chromium profile per golem. Set `FAUVE_BROWSER_DRIVER=fake` to record the actions without launching Chromium. The user can take the browser over and release it. Taking over opens it full screen, with back, forward, reload, and an address bar, as in a browser of his own.

If you still have control of the agent’s browser, tell it “Take back control and continue.” The agent can call `browser_reclaim` without arguments. Choose **Approve once** in chat to return the same tab to the agent, even in Autonomous mode. Only the server owner can approve. If you deny the request or take control again while it is pending, you keep control. This tool leaves tabs in the Chrome extension and the separate host sign-in window alone.

The desktop can create a cron routine or a local webhook. The gateway runs due cron rows every 15 seconds while Settings has Run scheduled routines on. `FAUVE_SCHEDULER=off` only turns it off by default. A webhook is `POST /v1/hooks/<routine id>` on this gateway. A quiet routine asks the model to reply `NO_REPLY` and then drops that turn.

With a command-capable ACP agent, Coder can run commands such as `gh pr view` and `az repos pr show` in a private chat or scheduled routine. The CLI must be installed and signed in on the gateway. **Autonomous** approves each command and records it in the owner’s audit log. With Autonomous off, each command needs a fresh approval, including in quiet routines. Commands run with the gateway account’s access and can change files. Use `/code` or `/ship` for engineering work in a configured project. Webhooks, delegated requests and board cards cannot run commands directly through Coder.

In a private chat, the owner can ask Medic to change its own settings, instructions or routines. Review each change on its approval card, even with **Autonomous** on. Medic keeps its built-in skill and stores your instructions separately.

A user message records the device that sent it. `in local ` queues the rest on that device. A risky `/do` inside that prefix follows the same approval settings, and the node writes to its own sandbox.

## Companion model and usage

Above the companion message box, select the current brain to change the harness, model or thinking effort. The same picker is available in **Agent settings → Brain**. Browsing another provider leaves the current selection in place until you choose **Use**. Available models and effort levels depend on the provider.

## Provider quotas

As the server owner, choose **Usage** beside the model to check provider limits. On narrow screens, tap the gauge icon. Choose **Token usage** in the popover for the full history. You can also open **Behind the scenes → Usage** from the companion or **Settings → Usage**. Each gauge shows how much of a provider allowance you have used, how much is left and when it resets, when available. Use **Refresh provider usage** to bypass the gateway’s one-minute cache. The period and golem filters apply only to the local token history below the gauges.

Claude Code, OpenCode Go and Codex report the limits of the account connected on the host. Antigravity CLI 1.5.22 or later can report separate limits for each model group through [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/). Mistral Vibe can report a monthly budget and a weekly limit through its ACP account interface. These readings depend on the installed version and plan. A signed-in account may have no reported quota.

## Requirements

Fauve Client connects to a gateway on another computer. The prebuilt client needs no developer tools.

- **Windows x64** with PowerShell and the [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/), included on Windows 11 and most Windows 10 systems.
- **macOS** on Apple Silicon or Intel with the built-in terminal tools.
- **Linux x64** with a graphical desktop, the EGL and OpenGL ES runtimes (`libegl1` and `libgles2` on Ubuntu), curl and sha256sum. The installer extracts the AppImage so you can run it without FUSE. If startup fails, check `~/.local/state/fauve-client/launch.log`.

## Install

Paste the command for your platform. You can inspect the [PowerShell installer](../scripts/install.ps1) or [shell installer](../scripts/install.sh) before running it.

**Windows · PowerShell**

```powershell
Invoke-RestMethod https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.ps1 | Invoke-Expression
```

**macOS or Linux · Terminal**

```sh
curl -fsSL https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.sh | sh
```

The installer verifies the SHA-256 checksum, installs **Fauve Client** for your user and launches it. The client lives in `%LOCALAPPDATA%\Fauve Client` on Windows, `~/Applications` on macOS, or `$XDG_DATA_HOME/fauve-client` (usually `~/.local/share/fauve-client`) on Linux. Windows adds a Start menu shortcut and Linux adds an applications menu entry. The builds have no publisher signature, so your OS may ask you to confirm the first launch.

On the host or any device paired as the owner, open **Settings → This server → Devices → Use a code or pair a computer**. Select your computer type and press **Pair a computer**. Paste the pairing link into the client or enter the gateway’s HTTPS address and one-time code. The client leaves your gateway and its data alone.

If the gateway runs on the same computer, open [http://127.0.0.1:4937](http://127.0.0.1:4937) in a browser instead. Fauve Client only pairs with a gateway that has an HTTPS address other computers can reach.

If **Update** only reloads the window, quit the old client and run the installer once. Starting with Fauve Client 0.236.9, the installed app checks for signed updates at launch, on wake and every 15 minutes. Select **Update now** to restart, or quit normally to install later. Under **Settings → General → About**, use **Check now** or turn off **Automatic desktop updates**. A newer server version alone does not mean a client update is available.

Use `--yes` for installation without launching or `--dry-run` to see the download URL and destination. The older `--client-only` command also uses the prebuilt client and ignores the checkout location.

#### Pair a Mac with a headless gateway

**Gateway found** means the client can reach the gateway. You still need a one-time code to authorize this Mac. Connect to the gateway host over SSH and run the following command there. Replace `4937` with the service's local HTTP port if you changed it. If the service sets `FAUVE_TRUST_LOOPBACK=false`, load its `FAUVE_GATEWAY_TOKEN` into the SSH session's environment first. Keep that token on the host.

```sh
if [ -n "${FAUVE_GATEWAY_TOKEN:-}" ]; then
  printf 'Authorization: Bearer %s\n' "$FAUVE_GATEWAY_TOKEN"
fi | curl -q -fsS --noproxy '*' -H @- \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mac","platform":"darwin"}' \
  http://127.0.0.1:4937/v1/pairing
```

In Fauve Client, check the selected gateway address, enter the eight characters from the JSON `code` field in **One-time code** and choose **Connect** within ten minutes. The code works once. The installer's `pnpm pair` command creates a phone pairing instead.

### Install a gateway

On the computer that will host your agents, run one of these commands to set up the gateway and [web app](http://127.0.0.1:4937) from source. Keep the terminal open during setup. On Linux without a systemd user session, keep it open while Fauve runs.

**Windows · PowerShell**

```powershell
& ([scriptblock]::Create((Invoke-RestMethod https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.ps1))) --gateway-only
```

**macOS or Linux · Terminal**

```sh
curl -fsSL https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.sh | sh -s -- --gateway-only
```

### Source installation

Replace `--gateway-only` above with `--source` to open the graphical installation wizard. Headless systems use terminal prompts. For a local build of just the desktop client use `--source --client-only`. Use `--with-client` to build both the gateway and the desktop app.

- **Windows 10 or 11** with PowerShell and the built-in `tar.exe`.
- **macOS** with curl and Apple’s Command Line Tools for the native helpers. If the tools are missing, the wizard opens the Apple installer. Choose **Install**, then press **Enter** in the terminal once it finishes.
- **Linux** with curl, tar, gzip and sha256sum.

The source installer uses a compatible Node.js (22.22.3+ on 22.x, 24.15+ on 24.x, or 26+) and pnpm 10. If needed, it downloads a checksum-verified Node.js 24 for x64 or ARM64 and uses npm to install the pinned pnpm version. These tools stay in `~/.fauve/tools`. Your system PATH stays unchanged.

Building the desktop app from source needs Rust stable 1.90 or newer and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), including the C++ build tools on Windows or WebKitGTK 4.1 on Linux.

The installer clones the public repository into `~/fauve` (`$HOME\fauve` on Windows). Without Git, it downloads and extracts the source automatically. Git-based updates require a clone. Keep the folder in place. Running the command again reuses it without pulling changes or overwriting local edits. Set `FAUVE_DIR` to choose another folder or `FAUVE_REPO_URL` to clone a different repository with Git.

From an existing checkout, run `sh scripts/install.sh --source` or `.\scripts\install.ps1 --source`. Both accept `--dir <path>` and `--help`. With Node.js on your PATH, `node scripts/install.mjs` runs the wizard directly and `node scripts/install.mjs --pair` pairs a phone with a running gateway. With pnpm installed, use `pnpm wizard` or `pnpm pair`.

### Service and pairing details

For a gateway installation the wizard runs `pnpm install` and `pnpm build` (and `pnpm --filter @fauve/desktop tauri build` with `--with-client`), then writes the launchd agent `~/Library/LaunchAgents/com.fauve.gateway.plist` (logs in `~/Library/Logs/Fauve/gateway.log`), the systemd user unit `~/.config/systemd/user/fauve-gateway.service` or a Windows scheduled task. The service runs `node --experimental-sqlite dist/index.js` in `apps/gateway` on `127.0.0.1:4937` (`--port`), with your `PATH` and no token. Restart it with `launchctl kickstart -k gui/$(id -u)/com.fauve.gateway` or `systemctl --user restart fauve-gateway.service`; after a `git pull`, run the wizard again. On Linux, `loginctl enable-linger` keeps it running after you log out. For unattended installation use `--gateway-only`, `--with-client` or `--client-only` with `--yes`. Add `--dry-run` to print the plan first. Unattended installs leave the desktop app closed.

On Windows the wizard registers the scheduled task `Fauve gateway <your user name>`. It needs no administrator rights, opens no window, starts when you sign in and keeps running on battery. If the gateway crashes, it starts again after 5 seconds. Its files and `gateway.log` are in `%USERPROFILE%\.fauve\service`. Running the wizard again replaces the task and the running gateway. If Windows refuses the task or it starts nothing, for example because of a company policy, the wizard says so and removes it. The gateway then runs in the wizard's window, or prints the command to start it with `--yes`.

```powershell
schtasks /Run /TN "Fauve gateway $env:USERNAME"        # restart
schtasks /End /TN "Fauve gateway $env:USERNAME"        # stop until you sign in again
schtasks /Delete /TN "Fauve gateway $env:USERNAME" /F  # remove, after /End
Get-Content -Wait "$HOME\.fauve\service\gateway.log"
```

The terminal wizard’s phone pairing step reads the phone address from `--phone-url`, from `tailscale serve status`, or from `FAUVE_TLS_CERT` with `FAUVE_HOSTNAMES`, and asks the gateway for a code with the same `POST /v1/pairing` as Settings › This server › Pair a phone, on loopback. With `FAUVE_TRUST_LOOPBACK=false`, set `FAUVE_GATEWAY_TOKEN` in the shell that runs it.

### Manual installation for development

To work on the source without the wizard, install the dependencies from the repository root.

```bash
pnpm install
```

Copy `.env.example` to `.env` on the host when you want to override the defaults. The sample file has empty secret fields on purpose.

### Agent tooling

Fauve uses the Monolith variant of [Harness Manifesto](https://github.com/fmflurry/harness-manifesto). With Bash, Git, Node.js, npm, jq and rsync available, run this once per checkout from the repository root.

```bash
pnpm harness:install
```

The [installer](../scripts/install-harness.sh) fetches a pinned commit and builds the project files locally. It leaves user profiles alone. If a target file already has different contents, the installer lists the conflicts and stops before copying anything. The generated files stay out of Git.

Open a new session in Fauve and review the project hooks before enabling them. In Codex, use `/hooks`. The clients use these locations.

| Client       | Project files                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Claude Code  | `.claude/` holds the rules, agents, commands and hooks. Your model and permission approvals stay under your control.    |
| OpenCode     | `.opencode/` holds the configuration, agents, skills and plugins. Its primary agent may use every tool without asking.  |
| Codex        | `.agents/skills/` holds the shared skills. `.codex/hooks.json` calls the adapter in `.codex/harness-manifesto/plugin/`. |
| Mistral Vibe | `.vibe/` holds the agents, prompts, skills and project configuration. Vibe follows the hook rules through instructions. |
| Antigravity  | `.agents/plugins/fmflurry-harness/` holds the workspace plugin, including rules, skills and hooks.                      |

Vibe and Antigravity include the upstream CodeMemory MCP configuration. It uses `uvx` to launch the server when enabled.

### Give a local MCP server an API key

Ask the agent to add the server. Fauve reads action lines at the end of the agent’s reply. Any explanation must come first. If you see the raw `ADD MCP:` line followed by more text, ask the agent to retry with the line last. Pasting it into your own message cannot approve a server.

With Autonomous on, Fauve adds the server immediately. Otherwise, review the command on the approval card. For Brave Search, check the command and package in Agent settings before granting access to the key. Only give credentials to a command you trust.

1. In **Settings › Secrets**, save the API key as `BRAVE_API_KEY` and grant it to the agent.
2. In **Agent settings › MCP servers**, choose **Edit server** for `brave-search`. To add it manually, choose **Local command**, enter `npx` and put `-y` and `@brave/brave-search-mcp-server` on separate argument lines.
3. Under **Environment variables from Secrets**, enter `BRAVE_API_KEY={{secrets.BRAVE_API_KEY}}`. Choose **Replace server** or **Add server**, then send a new message.

Only the owner can bind variables. Each line maps one environment variable to a single vault reference. The names can differ. Fauve resolves up to ten references per server for the current agent and sends the values to the ACP client to launch the command. If any grant is missing, Fauve omits that server for that turn. This also applies to server-wide commands. Change the key in **Settings › Secrets** to rotate it.

## Run the host

If the wizard started the gateway, [open Fauve](http://127.0.0.1:4937). The following command is for development with a separate Angular server.

```bash
FAUVE_PROVIDER=echo pnpm dev:host
```

That builds the web app the gateway serves to phones, then starts the gateway on `http://127.0.0.1:4937` and the Angular app on `http://127.0.0.1:4200`. Connect, then the sidebar names that server and shows a connected dot. Create a golem, select it, and send a message. The reply is `Echo: ` plus your text, and a reload shows the same transcript.

New gateways enable **Autonomous** by default. The following command writes a file in the agent’s sandbox without asking for approval. To try the approval flow, first turn off **Autonomous** in **Settings → This server → Behaviour & approvals**. You can also start the gateway with `FAUVE_AUTONOMOUS=off`. A saved setting takes precedence.

```text
/do write_file notes/hello.txt hello from fauve
```

With **Autonomous** off, the gateway pauses and the desktop shows an approval card. Approve once writes the file under `FAUVE_DATA_DIR/sandbox/<bot id>/`. Deny leaves the file unwritten. Always allow remembers that golem and `write_file`, so the next write skips the card. The wait defaults to 60 seconds (`FAUVE_APPROVAL_TIMEOUT_MS`) and then the approval expires. Paths must stay inside that golem's sandbox. The path is a single token, so spaces in the path are not supported.

The gateway writes `data/fauve.sqlite`. Change the directory with `FAUVE_DATA_DIR`. The gateway scripts set `NODE_OPTIONS=--experimental-sqlite` because Node 22 still marks `node:sqlite` experimental.

The gateway backs up `fauve.sqlite` once a day into `FAUVE_DATA_DIR/backups` and keeps the last seven daily copies. Set `FAUVE_BACKUP_DIR` to a folder on another disk to survive the loss of this one, or `FAUVE_BACKUPS=off` to stop the daily copy. Settings › Backups makes one on demand, deletes one and prepares a restore, which runs at the next gateway start. If the gateway cannot start, write the file name of a backup in `FAUVE_DATA_DIR/restore.json` as `{"id":"fauve-….sqlite"}`, then start it. A backup holds the vault in plain text, like the database. It does not hold attachments, workspaces or browser profiles.

To open the native window instead of the browser tab, build the gateway once and let Tauri supervise it. Do not also run `pnpm dev:gateway`, or two processes will want the same port.

```bash
pnpm --filter @fauve/gateway build
FAUVE_GATEWAY_SCRIPT="$PWD/apps/gateway/dist/index.js" pnpm --filter @fauve/desktop tauri dev
```

The shell spawns `node --experimental-sqlite` on that script when the saved URL is loopback. It health-checks `GET /health`, restarts with backoff, and kills the child on quit. The status line reads Gateway running, Gateway starting, Gateway restarting, Gateway stopped, or Gateway unavailable. Set `FAUVE_MODE=client` when this window should attach to a gateway that is already running, even on loopback. `FAUVE_NODE` overrides the Node binary. Inside the shell, `connection_defaults` reads `FAUVE_MODE` and `FAUVE_GATEWAY_URL` when the laptop has not saved a URL yet.

### Parallel sessions

New gateways enable **Agents work in several sessions** with a limit of 3 sessions per agent. In **Settings → This server → Behaviour & approvals**, you can turn it off or set **Parallel sessions per agent** to a number from 1 to 12. Individual agents can override the server switch. Raising the limit starts waiting work immediately. Lowering it lets active sessions finish before new ones start.

Type a follow-up while a session is running to steer the task immediately. Select a session in the composer or reply to one of its messages to choose the worker. Auto can still start a separate task for independent work. Use **+ New** or `/new` to start one explicitly. Separate tasks wait when all session slots are in use.

- “What failed so far?” goes to the running worker. Use `/btw What failed so far?` for a separate, tool-free Quick Ask.
- “Also check the release branch” changes the task even without a quote or a correction keyword.
- “Once the build passes, publish the notes” reaches the worker immediately. The worker must check the result before publishing.

Agents that support live messages receive the update directly. Vibe can cancel its current prompt and continue in the same session. If the agent cannot take a live change or you include a file or screenshot, Fauve interrupts the prompt and restarts it with the updated conversation in the same session. A pending permission request expires when its prompt is interrupted.

Choose **Quick Ask** on a waiting task to ask about it without losing your draft or moving the task. Quick Ask uses the available context without running tools, so it cannot independently verify a live result. Each agent can answer one Quick Ask at a time.

### Card reasons and history

Open a card and use **Reason** to explain its current column in up to 4,000 characters of Markdown. Choose **Preview** to check the formatting and **Save** to keep the note. To explain a move, select the destination column, write the reason and choose **Move**. Agents can also pass a `reason` to `move_card`.

Reordering keeps the current reason. A change of column starts with an empty reason unless you supply a new one. Expand **History** on an active or archived card to read earlier reasons alongside the recorded edits, moves and runs. The newest events appear first. Choose **Older events** to go further back.

### Checking board pull requests

A golem with the Board capability can call `check_card_prs` with `boardId` and `cardId` from a chat or a scheduled routine. The call leaves the card in place and returns a `pulls` list with each link and its state (`open`, `closed`, `merged`, `unknown_repo` or `unavailable`). For `unknown_repo`, use `link_pr` with the full GitHub URL. For `unavailable`, check the gateway's GitHub access.

On boards requiring merges, `move_card` to `done` checks GitHub again. It leaves the card in Review until every linked PR has merged. A run that ships also needs a PR from its own report merged since that run started. Neither tool merges a PR or accepts a force flag.

The gateway checks Review cards at startup and every minute. Full GitHub links work without `FAUVE_PR_WATCH_REPO`. That setting supplies a default for unambiguous bare numbers on cards without a checkout. Set `FAUVE_PR_WATCH_EVERY_SECONDS` to at least 15 to change the interval. `FAUVE_PR_WATCH=off` disables polling and leaves on-demand checks available.

The gateway uses GitHub CLI. If the active account cannot see the repository, board status checks can try other accounts signed in to github.com on that host. Only the read command receives the alternate token. The active account stays unchanged. Set `GH_TOKEN` or `GITHUB_TOKEN` on the gateway to restrict lookups to one credential.

### Branch names of board cards

Coder gives each board card its own branch and worktree in `<project>-wt`. By default they are called `fauve/card-<key>` and `fauve-<key>`. To use your team's names, commit `.fauve-branches.json` at the root of the project:

```json
{ "branch": "<type>/[<id>-]<slug>", "defaultType": "feat" }
```

- `<type>` is the prefix of the card title when it is `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style`, `test` or your own `defaultType`. Otherwise it is `defaultType`, which is `feat` unless you set it.
- `<id>` is the number of the Azure DevOps work item linked to the card. It goes between square brackets, and everything between them disappears when the card has none.
- `<slug>` is required and comes from the rest of the title, in up to 40 letters, digits and hyphens.
- No part of the name can be reserved, such as `con` or `head`, and the name cannot start with `origin/`, `refs/`, `heads/`, `tags/` or `remotes/`.

`fix(cart): empty cart` linked to work item 12345 gets the branch `fix/12345-empty-cart` in the folder `fix-12345-empty-cart`. If a local or already fetched branch, a folder or another card of this gateway has that name, the card adds six characters of its own key.

A card keeps the names it got on its first run. Changing its title, its work item or the file only affects cards that have not run yet. Each computer reads the file from the commit its project folder is on. With a file Fauve cannot read, new cards stop with a message and no branch is made. A paired desktop needs a version with this feature, and an older one keeps the default names.

Fauve records which card owns a branch as `branch.<name>.fauveCard` in the local Git configuration. If you rename that branch, or delete and create it again, it becomes yours and Fauve never works on it. The card may then refuse to run, or get a new branch.

### Source updates

Local builds work without a remote. The update commands that fetch a newer branch require an upstream. When working offline, rebuild the checked-out sources with `pnpm build` and restart the local gateway.

### Automatic recovery on macOS

The wizard installs a watchdog alongside the macOS background service. On an existing installation, run this once from the updated host checkout while the gateway job is loaded. It works even when the gateway process has crashed.

```bash
node scripts/install.mjs --watchdog-only
```

The installer detects `com.fauve.fauve-gateway` or `com.fauve.gateway`. For a custom HTTP port, add `--port 4800` with the actual port. Keep the checkout and Node installation in place. Rerun the command if either moves.

While the user is logged in, launchd checks `http://127.0.0.1:4937/health` every 15 seconds. After three failures over at least 30 seconds the watchdog restarts the gateway job and checks that it answers. It waits at least five minutes between attempts. A network outage between client and host cannot trigger recovery. Use `launchctl bootout` on the gateway for intentional downtime. The watchdog leaves unloaded services alone.

Check the monitor and its recovery log with the following commands. The log appears on the first recovery attempt.

```bash
launchctl print "gui/$(id -u)/com.fauve.gateway-watchdog"
tail -n 20 ~/.local/share/fauve/logs/watchdog.log
```

To remove monitoring while leaving the gateway running, unload the watchdog and move its plist out of LaunchAgents.

```bash
launchctl bootout "gui/$(id -u)/com.fauve.gateway-watchdog"
mv ~/Library/LaunchAgents/com.fauve.gateway-watchdog.plist ~/Library/
```

If the log reports `Cannot read coder_targets`, the gateway stays available with operator-defined Coder destinations. Saved Coder settings are read-only and automatic Harness updates pause to preserve the original row. To inspect its storage type and length without exposing the settings, run the following against the host database.

```bash
sqlite3 -readonly /path/to/fauve.sqlite 'SELECT typeof(value), length(value) FROM coder_targets WHERE id=1;'
```

A BLOB can hold valid UTF-8 JSON. The gateway accepts this form without converting the row.

### Restart the installed gateway

On the original two-job Mac installation, one command builds, restarts and checks the gateway. Do not run a build or `launchctl` by hand first.

```bash
bash ~/fauve/scripts/restart-gateway.sh
```

It builds `@fauve/gateway` and `@fauve/shared` from HEAD. If `apps/gateway/dist/build-info.json` still does not name HEAD, it refuses and exits 1. Otherwise it detaches and waits 20 seconds (`--delay`) so the caller's turn can finish. Then it kickstarts the node job and the gateway job once, and polls `GET /health` until the new process reports HEAD's `sha`. An HTML page never counts as healthy.

Each result is appended to `~/.local/share/fauve/logs/restart.log` as a line such as `sha=<HEAD> event=health result=up`. The other results are `result=down` (the gateway never came up) and `result=stale` (it is up but runs another sha, or the dist was older than HEAD), each with a `reason=`. In the next turn, check the result:

```bash
bash ~/fauve/scripts/restart-gateway.sh --status
```

`--status` exits 0 when the gateway is up on HEAD, 3 while the restart is still pending, and 1 otherwise. `--foreground` waits for the result instead of detaching. `--no-build` only checks the dist. `--dry-run` prints the plan and does not build or call launchctl. Do not hand the script to `launchctl submit`: launchd keeps that job alive and runs a failing script again.

## Run the client

The client is the same desktop app with a different gateway URL.

1. On the host, bind an address the laptop can reach. The default `127.0.0.1` is only visible on the host.

   ```bash
   FAUVE_HOST=0.0.0.0 pnpm dev:gateway
   ```

   Set a shared token before binding a non-loopback address. Loopback does not require it. If the token is empty, a non-loopback peer is rejected.

   ```bash
   FAUVE_HOST=0.0.0.0 FAUVE_GATEWAY_TOKEN='replace-me' pnpm dev:gateway
   ```

   Keep the gateway off the public internet. It closes a connection from an address that is not on a private network before reading it, and it warns at start when a plain HTTP address is bound off loopback, because a token sent there is not encrypted. There are two ways to an encrypted address:

   - Tailscale. Install it yourself, log in, and run `tailscale serve --bg 4937` on the host. The gateway does not log in and does not read an auth key. `FAUVE_TAILSCALE=mock` is what tests use. `FAUVE_TAILSCALE=serve` only reports that command and `FAUVE_TAILSCALE_HOSTNAME` when you set it.
   - No Tailscale. The gateway serves HTTPS itself with your own certificate. See [Run without Tailscale](#run-without-tailscale).

   The shared token is still the host. A phone uses the device token from pairing.

2. On the laptop:

   ```bash
   pnpm dev:client
   ```

3. In the app, set Gateway URL to the host, for example `http://100.x.y.z:4937`, a Tailscale HTTPS name, or `https://mini.home.arpa:4938` when the gateway serves HTTPS itself. Put the same value in Gateway token. Press Save connection. The badge reads Client, and the status line reads Remote gateway. The shell does not spawn a second process. Golems, messages, and approvals still come from the host's database.

Loopback hostnames (`localhost`, `127.0.0.1`, `::1`) are host mode. Every other address is client mode (`apps/desktop/src/app/core/rules/desktop-mode.rule.ts:3`).

### Browser stays blank or has no live view

`FAUVE_BROWSER_DRIVER=fake` simulates navigation: it keeps `about:blank` and has no live view. The gateway warns about this at startup, and the Browser panel shows the host-side remedy instead of retrying forever.

On the **gateway host** (the host for a remote client), unset `FAUVE_BROWSER_DRIVER` or set it to `playwright` in the environment of the service that starts the gateway, then restart that service. Changing a client's environment does not change the host browser. Install Chromium on the host if it is missing:

```bash
pnpm --filter @fauve/gateway exec patchright install chromium
```

Reopen the Browser panel and open a public page to check both its live image and its content. A running status alone does not prove that a page loaded. If the host already selects Playwright but still reports no live view, check that the service runs the current gateway entry point and that the app connects to that gateway.

### A website refuses the bot browser

The bot browser uses the host's installed Google Chrome when there is one, because it is the browser websites expect. Without Chrome it uses the bundled Chromium, which tells a website it is Chromium, not Chrome. With neither, it uses the headless shell, which websites detect; the gateway then writes a warning to its log each time a bot browser opens. If a site refuses the bot, install Google Chrome on the gateway host, then close and reopen the bot's browser. The browser hides the usual signs of automation, but a site can still refuse it from its address, its behaviour, or a captcha.

Google refuses to sign in from a headless Chrome ("This browser or app may not be secure"), so the gateway starts the bot's Chrome as a real window and keeps it minimized: you will see it in the Dock of the host, and it can flash up when a tab opens or changes. A page in that browser can write to the host's clipboard (and, through Universal Clipboard, your other Apple devices), so do not paste blindly after using it. This needs the gateway to run in the logged-in user session on the host. Without a screen it falls back to headless and says so in its log. Set `FAUVE_BROWSER_WINDOW=headless` to keep it headless on purpose.

## Open the host from a phone or any browser

The gateway serves this host's own web app at its address, as an installable web app (PWA). Build it once, then start the gateway:

```bash
pnpm build
FAUVE_HOST=0.0.0.0 pnpm --filter @fauve/gateway start
```

The gateway's `start` (and `pnpm dev:host` or `pnpm dev:gateway`) builds the web app first, so after a `git pull` a restart serves the matching app. A phone's app reloads itself once when its host is newer; Settings › General › About shows both versions, and says to run `pnpm --filter @fauve/desktop build` on the host if the phone is still behind. The gateway serves `apps/desktop/dist/desktop/browser` at `/` with no token, like the pairing route. Every `/v1` call the app makes still needs a token. Set `FAUVE_WEB_ROOT` to serve another build. The desktop's `build` writes into a staging folder next to `dist/desktop` and renames the new `browser` into place only once it built, so the old build is served for the whole build and a failed build leaves it in place. If there is no `index.html` there, a page load (a `GET` outside `/v1` and `/health`) gets a 503 page, "Fauve is updating, try again in a moment", that reloads itself every 5 seconds; the API keeps its 401.

1. On the host or any device paired as the owner, open **Settings → This server → Devices**. Check that the gateway’s HTTPS address uses the `tailscale serve` name or `https://<host>:4938` when the gateway serves HTTPS itself. Press **Show pairing QR code**. The code grants owner access, works once and expires in 10 minutes.
2. Scan the QR code with your phone. To pair manually, choose **Use a code or pair a computer → Pair a phone** instead. Open the host’s HTTPS address on the phone, enter the code under **Pairing code** and press **Connect**.
3. Add the app to your home screen. HTTPS enables installation on Android, microphone access and notifications. The phone keeps its own device token, which the host can revoke. A token typed instead of a code is kept only until the page closes.

A desktop browser can open the same address. It takes a pairing code or the shared token. On a narrow screen, the golem sidebar and the golem panel cover the chat, and picking a golem closes the sidebar.

## Run without Tailscale

Tailscale is one way to reach the host, not a requirement. On a home network, WireGuard, or any other VPN, the gateway serves HTTPS itself, and no third party sees the traffic, the host's name, or an account.

1. Make a certificate for the name or address your devices will use. [`mkcert`](https://github.com/FiloSottile/mkcert) creates a private certificate authority on the host and signs with it. Nothing is published.

   ```bash
   mkcert -cert-file ~/.fauve/tls/cert.pem -key-file ~/.fauve/tls/key.pem mini.home.arpa 192.168.1.10
   chmod 600 ~/.fauve/tls/key.pem
   ```

   `mkcert -CAROOT` prints the folder that holds the authority: `rootCA.pem` and `rootCA-key.pem`. Golems run commands as you on the host, and whoever holds `rootCA-key.pem` can sign a certificate for any site your devices then trust. Once the certificate is made, move `rootCA-key.pem` off the host, to a disk you keep offline; you need it again only to make the next certificate. Making the authority on another machine works too.

2. Start the gateway with it. The plain listener stays on `127.0.0.1` for the host's own app and its agents. HTTPS listens on `0.0.0.0:4938` unless `FAUVE_TLS_HOST` and `FAUVE_TLS_PORT` say otherwise.

   ```bash
   FAUVE_TLS_CERT=~/.fauve/tls/cert.pem FAUVE_TLS_KEY=~/.fauve/tls/key.pem pnpm --filter @fauve/gateway start
   ```

3. Trust the certificate authority on each device. Send `rootCA.pem` to the device, never `rootCA-key.pem`. On a Mac, add it to the keychain and mark it trusted. On an iPhone, install the profile, then turn it on under Settings › General › About › Certificate Trust Settings.

4. Open `https://mini.home.arpa:4938` on the device and pair it with a code, as above.

Who can connect: loopback, the private IPv4 ranges, `100.64.0.0/10` (the tailnet's range), link-local, `fc00::/7`, the host's own addresses, and its IPv6 network. Any other peer is closed before a byte is read. The first 50 refused addresses are logged once each. `FAUVE_PRIVATE_NETWORKS` adds networks of yours, for example `FAUVE_PRIVATE_NETWORKS=203.0.113.0/24`. A host MCP server over HTTP may then sit on a listed network too, never on loopback. `FAUVE_PEERS=any` accepts every peer; set it only when something else keeps the internet out.

The check sees the address a connection comes from, nothing more. A proxy on the host, or a router or container that rewrites the source address, hides the real peer, and the token is then the only check. The same holds for neighbours on a provider that puts customers in `100.64.0.0/10` or in one shared IPv6 `/64`.

If the HTTPS port cannot be opened, the gateway says so in its log and keeps serving the plain listener.

Behind a proxy on the host that is not Tailscale (Caddy, nginx), set `FAUVE_HOSTNAMES` to the name the proxy serves and `FAUVE_TRUST_LOOPBACK=false`, since the proxy connects from `127.0.0.1`.

## Local CLI and loopback API

`fauve` starts a golem from outside the app: a git hook, CI on the host, or a keyboard shortcut. It talks to a second listener of the gateway, on `127.0.0.1:4939` only, whatever `FAUVE_HOST` says.

Install it on the host, once:

```bash
pnpm install
pnpm build
cd apps/cli && pnpm link --global          # puts fauve on your PATH (run `pnpm setup` first if pnpm asks)
```

The gateway writes the token when it starts, to `~/.config/fauve/local-api-token`, 32 random bytes as hex, with mode `0600` in a `0700` folder. It puts the mode back to `0600` if it changed. Only your user can read it, and the CLI sends it as a `Bearer` header, never in the address. `FAUVE_LOCAL_API_TOKEN_FILE` moves the file for both, and `FAUVE_LOCAL_API_PORT` moves the port. The HTTPS front ([Run without Tailscale](#run-without-tailscale)) defaults to 4938 and the local API to 4939, so both run together. `FAUVE_TLS_PORT` and `FAUVE_LOCAL_API_PORT` still move them (point the CLI with `FAUVE_LOCAL_API_URL` or `--url`); if they land on the same port, the gateway starts without the local API and says so in its log.

```bash
fauve golems                                   # names and ids
fauve run "Nimbus" "Review the last commit"    # prints the run id and a follow command
fauve run "Nimbus" "Review the last commit" --wait          # prints the report
fauve run "Nimbus" "Review the last commit" --wait --json   # one JSON object
fauve follow <run-id>                          # wait for a run started earlier
```

`--wait` exits 0 when the run is done, 1 when it failed, 2 on a refusal (unknown or sealed golem, rate limit, bad token), and 3 when the gateway does not answer or `--timeout` (default 1800 s) passes. Ctrl-C stops following, exits 130, and leaves the run going. `--url` and `--token-file` override the defaults.

Three uses:

- Git hook, `.git/hooks/post-commit`, which returns at once:

  ```sh
  #!/bin/sh
  fauve run "Nimbus" "Review commit $(git rev-parse --short HEAD) in $(pwd) and note anything risky" >/dev/null
  ```

- CI on the host, which fails the job when the golem's run fails:

  ```sh
  fauve run "Nimbus" "Run the release checklist for $GITHUB_SHA" --wait --timeout 900
  ```

- Keyboard shortcut (macOS Shortcuts › Run Shell Script, or Raycast):

  ```sh
  /opt/homebrew/bin/fauve run "Scribe" "$(pbpaste)" --wait | pbcopy
  ```

The API answers `POST /v1/run`, `GET /v1/run/<id>`, `GET /v1/golems`, and `GET /health`, and nothing else. It refuses any request with an `Origin`, an `http(s)` `Referer`, or a `Sec-Fetch-Mode` header, sends no CORS header, and takes only a `127.0.0.1` or `localhost` `Host`, so a web page cannot call it. Each golem takes at most 30 runs an hour on a sliding window; the 31st is `429 golem_rate_limited` with `Retry-After`. A refused run does not count.

The token has no owner rights. A run is an unattended turn of the golem, like a board card: it works with the golem's own workspace, skills, memory, MCP servers, and model. Through this API it cannot approve or answer an approval, change a setting, delete a golem, read the gateway token, or read any route of the main gateway. A golem shared with a member is refused.

## Desktop installers

### Standalone client releases

To publish the client, push a dedicated `client-vX.Y.Z` tag on a commit from `master` with that project version. The [client-release workflow](../.github/workflows/client-release.yml) uses the `client-only` Tauri configuration and creates a release with a Windows executable, a universal macOS app archive, a Linux AppImage and `SHA256SUMS`. Only the publish and promotion jobs have write access. Pull requests run the build with read-only permissions. Keep the desktop updater’s `vX.Y.Z` tags separate.

Before upload, each runner installs the candidate over a running test executable in a temporary directory, starts the new binary and checks its version. The publish job uses the dedicated `FAUVE_CLIENT_SIGNING_KEY` secret to sign the tag and checksums with Ed25519. It verifies the signature against the public key embedded in the client before creating the release. Preserve that key across releases. Key rotation requires a transition version trusted by installed clients.

After publication, the `promote` job downloads all five assets from the stable release. It verifies the tag, signature and checksums against the public key on `master`, then updates `scripts/client-update.txt` and both installer URLs in one commit. A late job cannot roll back the feed or replace the contents of the same version. If promotion fails, inspect the job log and rerun the failed job. For a manual recovery, download all five assets into an empty directory, run `GITHUB_REF_NAME=client-vX.Y.Z node scripts/client-feed.mjs promote <directory>` on current `master` and check `node --test scripts/client-feed.test.mjs` before committing those three files together.

Installed clients read the signed file from `master`, accept only a newer stable client version and verify their package again before installation. Source builds keep a manual release check.

### Desktop with a bundled gateway

The `desktop-bundle` workflow first runs `node scripts/stage-gateway.mjs`, then `tauri build --config src-tauri/tauri.bundle.conf.json`, on `macos-latest` (Apple silicon), `macos-15-intel` (Intel) and `windows-latest`. macOS gets one `.dmg` per CPU, since the bundled Node is per CPU. Windows gets an `.msi` and an NSIS `.exe`.

The workflow only runs when you ask for it, because a bundle takes a while.

- Run it by hand from the Actions tab to get the installers as run artifacts for 14 days.
- Dispatch it on a `v*` tag to attach the installers to a draft release when the tag has no release yet. The `version` workflow makes the tag for each version but does not start this build: `gh workflow run desktop-bundle.yml --ref v0.2.0` does. Publish the draft yourself. The build jobs only get a read token. The release job alone can write.

To build one on your own machine:

```bash
node scripts/stage-gateway.mjs            # Node + the gateway + the web app, for this OS and CPU
pnpm --filter @fauve/desktop tauri build --config src-tauri/tauri.bundle.conf.json
```

It writes the bundles for that platform under `apps/desktop/src-tauri/target/release/bundle/`. Windows installers have to be built on Windows. Without the stage step and the extra config you get the client-only app of earlier versions.

The installers are unsigned. On macOS, open the app once with Control-click and Open, or run `xattr -dr com.apple.quarantine /Applications/Fauve.app`. On Windows, SmartScreen asks you to confirm with More info and Run anyway. The Windows installer downloads WebView2 when the machine does not have it.

### Updates

The full desktop build has no default release repository, update signing key or installer feed. Source updates require an explicitly configured Git remote. Desktop releases need their own signing and update configuration before distribution.

### What the installed app does

The installer carries Node and the gateway (`resources/gateway`). On first launch the app asks where to keep its data (default: `~/Library/Application Support/app.fauve.desktop/data` on macOS, `%APPDATA%\app.fauve.desktop\data` on Windows), starts the gateway there, and remembers the folder in `setup.json` in its config folder.

In **Connect your agents**, install and sign in to at least one of Claude Code, OpenCode, Codex, Antigravity, Mistral Vibe and Grok. The gateway recognizes accounts already signed in to its provider profiles. OpenCode uses an OpenCode Go key. Codex launches its official CLI to sign in with ChatGPT. If you installed Codex separately, you can run `npx @openai/codex login` on this computer and select **Check again**. Connect more accounts on the same screen and use **Make default** to choose which one powers new golems. Setup verifies the selected account again when you finish. Pairing a client with an existing gateway skips provider setup.

The menu bar item (notification area on Windows) shows the server's status and has Start, Stop, Restart, Open server log, Launch at login, the version, Check for updates and Quit. Stop, Restart and Quit ask first when a golem has a running turn or background job (`GET /v1/host/activity`). Closing the window keeps the server running; Quit stops it.

- The log is `~/Library/Logs/app.fauve.desktop/gateway.log` on macOS (moved to `gateway.log.1` past 10 MB).
- Agents the app installs go to `<app data>/npm-global`, so an app update keeps them.
- If a gateway already answers on `127.0.0.1:4937` at the first launch (launchd, `pnpm dev:host`), the app uses it and starts none of its own. `FAUVE_GATEWAY_SCRIPT` still points the app at a development gateway, as in [Run the host](#run-the-host).

## Mobile (Expo)

The web app above is the phone client for now. The Expo app stays in the repository for a dedicated app later.

```bash
pnpm --filter @fauve/mobile start
```

The screen loads `GET /v1/bots` from the gateway URL (`apps/mobile/src/load-bots.ts`). Paste a pairing code and press Redeem pairing. The device token is shown in the field. Approve once, Deny, and Always allow post the pending approval. Claim local commands finishes the phone's queued commands. Open the project in Expo Go or a simulator. This repo does not sign an iOS build.

```bash
pnpm --filter @fauve/mobile typecheck
pnpm --filter @fauve/mobile bundle:ios
```

`bundle:ios` writes a Metro bundle. It does not need Xcode. Publishing to the stores is later.

## Versions

Fauve has one version. It is the same in every `package.json`, in `app.json`, in `tauri.conf.json`, in both `Cargo.toml` files and their lock files, and in `fauveVersion`, which the gateway reports at `/health`.

Each pull request moves it by one step, and the title says which:

| Title starts with | Step                      | Example            |
| ----------------- | ------------------------- | ------------------ |
| `feat`            | minor +1, patch back to 0 | `0.1.3` to `0.2.0` |
| `fix` or `perf`   | patch +1                  | `0.1.3` to `0.1.4` |
| anything else     | none                      | `0.1.3` stays      |

```bash
pnpm version:bump minor "Choose where each coding session runs."
pnpm version:bump patch "Restore the last active tab on startup."
pnpm version:check
```

The bump command adds a section to [CHANGELOG.md](../CHANGELOG.md). Write a short note describing what users can now do or what changed for them. If you omit the note, fill in the new section with at least one bullet before committing. Mention any required upgrade steps. For a manually numbered release use `pnpm version:set 1.0.0 "Release note"`. Without a note, `version:set` only repairs version files.

The version check requires one section per version, newest first, with the current version at the top. CI also checks that published versions remain in the history. Changes without a version bump need no extra section. Desktop and client releases link to the changelog at the exact commit they ship.

Run the bump in the branch, after bringing it up to date with `master`, and commit the files it changes. The `version` workflow fails a pull request whose step does not match its title, and checks again when you edit the title. After the merge it tags `master` as `v<version>`, once per version.

A revert of a feature or a fix is neither, so it keeps the version it finds: run `pnpm version:set <version on master>` in the revert's branch.

The rule never changes the major. 1.0.0 is a release cut by hand: a pull request titled `chore(release): 1.0.0` that runs `pnpm version:set 1.0.0`.

## Checks

Run `pnpm ci:local` from the repository root with the Node version in `.nvmrc`, pnpm, Bash and stable Rust with Clippy. On Linux, install the Playwright system dependencies for Chromium and WebKit first. The [script](../scripts/ci-local.sh) installs locked packages and browser binaries, checks versions, formatting, lint and production advisories, runs type checks, builds and tests the workspace, exercises the desktop and browser extension, then checks and tests the Rust supervisor. It stops at the first failure.

The script runs the [Fauve evaluation suite](../tests/harness-evals/README.md) offline before installing browsers. If the project Harness CLI is missing, it first runs `pnpm harness:install` with the [agent tooling prerequisites](#agent-tooling). Use `pnpm harness:eval` to check the suite on its own after installation.

Harness Manifesto 0.11.0 runs this script before opening a PR. Use `agent-harness local-ci run` on a clean commit to record a result and `agent-harness local-ci status` to check it. GitHub’s `ci` workflow is manual. Version checks, installer checks and releases have separate triggers.

See [Computer use performance](computer-use-performance.md) for a macOS fixture benchmark that exercises the gateway and native helper without controlling the desktop. The [live Mac benchmark](computer-use-live-benchmark.md) compares Chrome and TextEdit completion, latency and safety checks. The [randomized native benchmark](computer-use-native-benchmark.md) covers Preview, Numbers, Script Editor and TextEdit, including screenshot validation and interrupted tasks.

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:e2e
```

Lint and production builds fail on warnings. Angular limits the initial bundle to 500 kB and each component stylesheet to 4 kB. A failed web build keeps the last working version in place.

`pnpm test` runs the version script tests, the shared protocol tests, the gateway tests (80% coverage), the Angular unit tests, and the mobile tests. `pnpm test:e2e` starts from the connect prompt, resizes and searches the golem sidebar, creates a golem in the browser, checks the echo, approves a sandbox write, denies one, creates a routine, approves `send_message`, shows a device screenshot, checks the client badge, and adds, switches, and removes a server in Settings without writing the token to `localStorage`. GitHub Actions runs the same checks, plus `cargo test` for `crates/supervisor` and the `version` workflow. The `client-release` workflow also builds the standalone Tauri shell and tests the upgrade path on macOS, Windows and Linux when the client update code changes. `desktop-bundle` does, on macOS and Windows, but only when you dispatch it manually. The end-to-end gateway sets `FAUVE_SCHEDULER=off`. Tailscale is mocked. The computer driver is the in-memory one. There is no Apple signing step.

## Licence

MIT. See [LICENSE](../LICENSE).
