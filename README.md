![Fauve — Your AI agents, in one place](assets/brand/fauve-banner.en.jpg)

<p align="center">
  <strong>English</strong> · <a href="README.fr.md" lang="fr">Français</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#quick-start">Quick start</a> · <a href="#features">Features</a> · <a href="docs/reference.md">Docs</a>
</p>

**Fauve is a self-hosted workspace for your AI agents.** Give each agent a role, delegate tasks, and review the results in one conversation. Start on your computer and approve the next step from your phone.

## Quick start

On **macOS or Linux**, you’ll need Git and a [compatible version of Node.js](docs/reference.md#requirements).

Choose **Code → Download ZIP** and unzip Fauve where you want to keep it. Open a terminal in the extracted folder and start the [installation wizard](docs/reference.md#install).

```sh
sh scripts/install.sh
```

1. For the web app, press **Enter** to accept **Gateway only** and follow the prompts.
2. [Open Fauve](http://127.0.0.1:4937), click **Connect**, then choose **Shape my golem** to create your first agent.

If Fauve repeats your messages, go to **Settings → This server → Agents** to install an AI agent.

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

### Approve a file change

Moka wants to add “Test mobile sign-in” to `notes/beta.md`. Choose **Approve once** to write the file in the agent’s sandbox, or **Deny** to leave it untouched.

![Moka asks before writing the beta checklist. The approval card shows the file path and available choices.](assets/brand/approval.en.jpg)

Fauve stores conversations and settings in SQLite on your host. Requests to remote models go to the provider you choose. Available tools depend on your setup.

[Setup guide](docs/reference.md#install) · [Plugins](docs/plugins.md) · [Development](docs/reference.md#checks) · [MIT license](LICENSE)
