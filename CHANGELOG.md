# Changelog

## 0.249.0

- Run the Fauve review exercises with pnpm harness:eval. Local CI now checks them, including companion acknowledgments and verification of the exact PR commit.

## 0.248.0

- Your companion acknowledges each message while you wait, even when several tasks are running.

## 0.247.0

- Explain a board card’s status in Markdown and review its history, including earlier reasons, even after archiving.

## 0.246.3

- Update the gateway to run commands in private Coder chats and scheduled routines under your approval settings. You can also ask Medic to edit its own settings, instructions and routines with your approval.

## 0.246.2

- The companion now types on a laptop while processing files or running commands. Le Fat Chaton puts away the baguette while using a work accessory.

## 0.246.1

- See who received your request right away. Repeated waiting messages now share one expandable status in chat.

## 0.246.0

- Connect Grok from Agents with an xAI device code. Update paired clients before choosing Grok as the server default.

## 0.245.5

- Link several GitHub pull requests to one board card and repair missing repositories without forcing the card to Done. Update both the client and the gateway to use these controls.

## 0.245.4

- Computer use can group up to five inputs and return one screenshot. Each input still needs approval, and a sequence stops when the target or outcome is uncertain.

## 0.245.3

- Private agents with Calendar access can now read events in scheduled briefings. Update the gateway to enable this fix.

## 0.245.2

- Board agents and scheduled routines can check linked pull requests and move cards to Done after GitHub confirms the merges. Review cards with full PR links are checked automatically even without a default repository.

## 0.245.1

- Update the WebSocket library to ws 8.23.4 to fix two denial-of-service vulnerabilities. Update your gateway separately to get the server fix.

## 0.245.0

- Add immediate press feedback and a delayed top progress bar for user-initiated requests and navigations, show loading placeholders and pending labels in Companion Presets and Marketplace, and display a loading silhouette while 3D mascot shaders compile.
- Watch and workflow automations now respect Autonomous mode instead of forcing approval prompts that time out.

## 0.244.3

- Sync approval cards across devices, clear them on decision or expiry, and dismiss stale cards immediately.

## 0.244.2

- The machine control stop button now fits its text and stays below the navigation, so you can still reach every control.

## 0.244.1

- Scroll through long replies and routine cards together on a phone. Home keeps the message field in reach and frees up the space below it.

## 0.244.0

- Dictation now writes into the message while you speak. Pause for a moment and the phrase appears; there is no need to press stop first.
- The microphone is always visible in the message field. Beside it there is one button: Call while the field is empty, Send once it holds text or a file. To call, start from an empty field.
- Home is lighter. The suggestions under the message field are gone, and read updates open from the ☰ menu. New updates still show on Home.

## 0.243.0

- Keep updates in the conversation they belong to. Threads and channels now use the full width, with a shortcut to private chat and the current step beside the participants.

## 0.242.2

- Add graceful `SIGTERM`/`SIGINT` and update shutdown to the gateway, send `SIGTERM` before `SIGKILL` (and apply mode changes on reconfigure) in the supervisor, stop Coder child processes on desktop exit, automatically restart the chat search indexer after crashes, and count the SQLite WAL file in backup disk-space checks.

## 0.242.1

- When a coding session fails on a paired computer, Coder now shows the cause instead of a general message. Update Fauve on the gateway and on the paired computer.
- Private values on several lines, such as keys, are now masked in these messages too.

## 0.242.0

- On Windows, the gateway now starts by itself when you sign in and restarts after a crash. Run the gateway installer again to turn it on.
- Give the branches and worktrees of board cards your team's names: commit a `.fauve-branches.json` file in the project. See [Branch names of board cards](docs/reference.md#branch-names-of-board-cards).
- Coder can launch Claude Code on Windows without setting `CLAUDE_CODE_EXECUTABLE`, and board cards get their worktree there.
- When a coding session on the gateway fails, Coder shows the error the agent reported.
- The search screen of Fauve Client says how to open a gateway that runs on the same computer.

## 0.241.2

- In hand now shows a preview of your typed prompt when the session is titled “Voice call”.

## 0.241.1

- Fix desktop Tauri permissions for opening tmux sessions (with Linux terminal fallbacks), resolve active macOS keyboard layouts for computer use, prevent dismissing the notch from hiding the main window, route non-bot push notification taps, and handle CRLF-delimited SSE streams.

## 0.241.0

- Drag the divider to widen the chat beside a board. Update the gateway to record new conversations and activity against the open board. Each board shows only its own activity. Older conversations remain on Home.

## 0.240.2

- Review and approve a new agent directly in your companion chat without seeing the raw draft.

## 0.240.1

- Your companion now replies as soon as it has finished, instead of waiting up to five minutes for another agent. It is also told not to repeat work it handed over, and casual questions no longer use maximum reasoning effort by default.

## 0.240.0

- See and change the harness, model and thinking effort above the companion message box. Open Usage beside it to check provider limits and token history.

## 0.239.2

- When a paired computer is missing from the coding machines, private agents now name it and explain what to check. Standalone Fauve Client before 0.237.0 cannot run coding sessions, so update it first.

## 0.239.1

- Reduce Fauve Client memory and GPU usage by disabling unbounded store snapshot history, revoking and pruning screenshot and attachment blob URLs, pausing 3D stage rendering while hidden, and capping high-DPI WebGL pixel budgets.

## 0.239.0

- Le Fat Chaton has a new body: a cat loaf cut from the same stones as its head. It wears a beret and a tricolor bandana, and holds a baguette. Existing companions change with the update. [#4](https://github.com/fmflurry/fauve/pull/4)
- Small portraits are taken again when a mascot is redrawn. [#4](https://github.com/fmflurry/fauve/pull/4)

## 0.238.0

- Ask your agent to take back its browser in chat. Approve once to continue on the same tab.

## 0.237.4

- Messages to a running session now redirect the task immediately, including questions, attachments and replies. If the agent cannot take a live update, Fauve interrupts the prompt and continues in the same session.

## 0.237.3

- Choose how to sign in or take control of your agent’s browser from chat. After sign-in, the agent can resume the same task and recover from an empty reply.

## 0.237.2

- Replying to a message in a running Vibe session now steers that task without requiring special wording.

## 0.237.1

- Keep local credentials and databases out of desktop bundles. Parakeet can install from a verified fallback if its archive changes.

## 0.237.0

- Ask a private agent to add a coding destination on a paired computer, keep the gateway available and choose where each task runs. Review the proposed change before saving.
- Change a board’s default destination while keeping its model, effort and Harness settings. If the folder check or the save fails, the previous settings stay in place.
- Adjust server settings such as the parallel session limit in a private owner chat.
- The standalone client now includes Coder discovery. Coding on another computer requires Node.js 22 or later, a signed-in ACP agent and a local checkout on that computer. Each session still needs local approval.

## 0.236.9

- Fauve Client now verifies and installs updates in the app. If Update only reloads your window, quit the client and install this version once. [#24](https://github.com/fmflurry/fauve/pull/24)

## 0.236.8

- Paired owners can generate a pairing code for another device. [#23](https://github.com/fmflurry/fauve/pull/23)

## 0.236.7

- Channels and threads now show a single message composer. [#22](https://github.com/fmflurry/fauve/pull/22)

## 0.236.6

- Local MCP servers can use keys from the vault. Fauve explains when a request belongs in a different chat. [#20](https://github.com/fmflurry/fauve/pull/20)

## 0.236.5

- Standalone client setup can discover gateways on Tailscale. [#18](https://github.com/fmflurry/fauve/pull/18)

## 0.236.4

- New gateways start with autonomy and parallel sessions enabled. [#21](https://github.com/fmflurry/fauve/pull/21)

## 0.236.3

- The companion home screen shows available updates and the action to take. [#19](https://github.com/fmflurry/fauve/pull/19)

## 0.236.2

- Companion selectors fit on screen without scrolling. [#5](https://github.com/fmflurry/fauve/pull/5)

## 0.236.1

- The model selector responds faster in long conversations. [#10](https://github.com/fmflurry/fauve/pull/10)

## 0.236.0

- Ask side questions and steer ongoing work while your agent continues its task. [#16](https://github.com/fmflurry/fauve/pull/16)
