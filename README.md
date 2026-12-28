![Fauve — Your AI agents, in one place](assets/brand/fauve-banner.en.jpg)

<p align="center">
  <strong>English</strong> · <a href="README.fr.md" lang="fr">Français</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#quick-start">Quick start</a> · <a href="#features">Features</a> · <a href="docs/reference.md">Docs</a>
</p>

**Fauve is a self-hosted workspace for your AI agents.** Give each agent a role, delegate tasks, and review the results in one conversation. Start on your computer and approve the next step from your phone.

## Quick start

**Web app prerequisites** · [Node.js 22.22.3 or a compatible version](package.json) and pnpm 10.33.4.

Clone the repository or choose **Code → Download ZIP** and unzip it. On macOS or Linux, run these commands from the project folder.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

1. Open [127.0.0.1:4937](http://127.0.0.1:4937) and click **Connect**.
2. Select **Shape my golem**, name your first agent, and wake it up.
3. Send a message. The `echo` mode repeats it so you can test the app without an API key.

**For AI replies**, stop the server with Ctrl+C and run `FAUVE_PROVIDER=ollama pnpm dev:gateway` if Ollama is running locally with `llama3.2` installed. Other options include [Claude Code, OpenAI-compatible APIs and ACP agents](.env.example).

## Features

Suppose you’re shipping a beta on Friday. Here’s how your agents can help.

| Feature                                                                     | Example                                                                                                    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Agents and delegation                                                       | Moka asks one agent to review sign-in and another to draft release notes, then sends you a single summary. |
| Shared memory                                                               | Save “The beta is invite-only” once so every agent knows who can sign up.                                  |
| Project boards and channels                                                 | Assign a card for mobile sign-in and discuss the fix in the beta channel.                                  |
| Scheduled routines                                                          | Get a weekday morning briefing on the bugs still blocking Friday’s release.                                |
| Voice conversations                                                         | Ask “What still needs testing?” on a call and follow the answer in the live transcript.                    |
| [Browser extension](apps/browser-extension/README.md)                       | Send the page you’re reading to Tab Pilot and ask which setup steps are missing from your guide.           |
| [Phone access](docs/reference.md#open-the-host-from-a-phone-or-any-browser) | Pick up the conversation on your phone and approve or decline a pending action.                            |

### Try an approval

Even in `echo` mode, you can paste this into the chat to create a one-line beta checklist.

```text
/do write_file notes/beta.md Test mobile sign-in before Friday.
```

Choose **Approve once** to write the file in the agent’s sandbox, or **Deny** to leave it untouched.

![Moka asks before writing the beta checklist. The approval card shows the file path and available choices.](assets/brand/approval.en.jpg)

Fauve stores conversations and settings in SQLite on your host. Requests to remote models go to the provider you choose. Available tools depend on your setup.

[Setup guide](docs/reference.md) · [Plugins](docs/plugins.md) · [Development](docs/reference.md#checks) · [MIT license](LICENSE)
