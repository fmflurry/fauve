# Ask the companion about Fauve

In a private chat, ask “Was your session usage unusual over the last 30 days?” or “Which sessions accounted for the peak on Tuesday?” The golem with the companion role answers directly when its provider accepts the gateway's ACP tools. Renaming it leaves the role intact.

For a change, try “Add Assistant from the Marketplace” or “Enable Agenda Fauve”. Review the target and the proposed change on the card. Only the owner can approve it. A proposal is pending until the gateway reports the result.

## Choose where coding sessions run

In a direct owner chat with a private golem, try “Add a second Shop destination called `shop-laptop` on my laptop, using Claude Code and `/Users/me/work/Shop`. Keep the gateway destination.” The golem reads the machine list and proposes the change. Approving a destination saves settings only. The desktop still asks before running each session.

- For independent tasks, start one request or card with `/code [shop-laptop]` and another with `/code [shop-gateway]`, followed by each task. Use the actual shortcuts from `/code`. A pinned card can use a different machine from the board default. A missing client stops that task. It never falls back to the gateway.
- For a permanent switch, ask the golem to make the new destination the board default in the same request. The gateway preserves the board’s explicit model, effort and Harness settings. It rejects incompatible choices such as tmux on a client. It never transfers automatic merging to a new destination.
- The paired owner desktop needs Coder discovery enabled, an installed and signed-in ACP agent, and the project folder. Standalone Fauve Client includes the worker and uses local Node.js 22 or later. A Mac can use Homebrew or nvm installations. Coder discovery works independently of screen control. A computer appearing under Computers alone does not establish a Coder connection.

### MCP calls for Projects and machines

Read `{"area":"coder"}` first. Use machine IDs from this response. `self` identifies the requesting device, which may have no active worker. To inspect one machine, use `query` with `{"view":"agents","machineId":"…"}` or `{"view":"models","machineId":"…","agent":"claude"}`. Use `{"refresh":true}` to refresh discovery, then read the updated inventory. If a folder is unknown, ask the owner for its absolute path on the selected machine.

```json
{
  "area": "coder",
  "change": {
    "save": {
      "id": "shop-laptop",
      "project": "Shop",
      "machineId": "<id from machines>",
      "agent": "claude",
      "directory": "/Users/me/work/Shop"
    }
  }
}
```

`save` creates a new shortcut. Optional fields are `model`, `effort` and `bestFor`. To edit a saved shortcut, use `{"update":{"id":"shop-laptop","effort":"high"}}` as the change. Omitted fields stay unchanged. Set an optional field to null to clear it. `{"remove":"shop-laptop"}` removes only the shortcut. Operator-managed destinations, busy checkouts and bindings used by boards are protected. Harness accepts `{"useHarness":true}` or `{"autoUpdateHarness":false}`.

For an explicit board switch, also read `{"area":"coder","query":{"view":"boards"}}`. Include `boardId` beside `save` or use `{"boardId":"…","target":"shop-laptop"}` for an existing destination. The gateway checks the approved path on the paired desktop before saving, including a Git marker for a board. This check returns a boolean. It sends no project contents and starts no session. The gateway verifies the saved revision and live machine again and commits a new destination and its board binding together. A rejection, timeout, intervening edit or failed write leaves both unchanged.

## What the companion can see and change

The `app` tool of `fauve-companion` returns the index with no arguments. Read one `area` for current values and available operations. Lists use `query.offset` and `query.limit`. Only the areas in the table with an approval path accept `change`.

| Settings section      | Area and coverage                                                                                                                                                              | Changes through this tool                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General               | `general` reads the requesting desktop’s theme, interface size, shortcuts, time display, code wrapping, images, discreet mode, mail app and update switch (null if unknown).   | None                                                                                                                                                                                                                                                        |
| Your golem            | `companion` shows the current identity, appearance, manner and preset labels. It can read the requesting desktop’s entry choice (companion or workshop).                       | None                                                                                                                                                                                                                                                        |
| Servers               | `servers` names the active gateway and, where available, its short custom alias. Other connections, default hostnames, addresses and bearer tokens stay on the client.         | None                                                                                                                                                                                                                                                        |
| This server           | `server` gives the effective values and `changeFields`. `agents`, `skills`, `connectors` and host-only `devices` give inventories.                                             | Approve names, scheduler, approval timeout, orchestration, default agent, models, effort, fallback order, parallel session limit, retention, companion manner, browser backend or speech. Autonomy, identity grants and sign-in stay outside this tool.     |
| Marketplace           | `marketplace` lists bundled golems and available plugin manifests by ID and version.                                                                                           | Approve `installGolem` by ID, including its skill without a scheduled routine, or `installPlugin` by `id@version` from the checked catalog. Local additions only. No publishing, code imports, remote MCP installation or connector setup.                  |
| Plugins               | `plugins` lists installed plugins, activation and record counts, plus the two built-ins.                                                                                       | Approve `{id, enabled}`. Built-ins use `fauve.agenda` and `builtin:shopping`. Agent switches, calendar selections and grants remain unchanged. Enabling restores access under existing rules, including the companion's access to enabled portable plugins. |
| Usage                 | `usage` has the dashboard and session views below.                                                                                                                             | None                                                                                                                                                                                                                                                        |
| Projects and machines | `coder` gives machine IDs, agent inventories, models, board defaults, shortcuts, availability and Harness flags. It omits saved paths and commands from the agent’s inventory. | Approve creating, editing or removing a destination, selecting a board destination or changing Harness flags. The owner sees the exact folder in the approval.                                                                                              |
| Computers             | `computers` gives names, enabled and online status.                                                                                                                            | None                                                                                                                                                                                                                                                        |
| Members               | `members` gives names, roles, permissions, disabled state and sharing counts.                                                                                                  | None                                                                                                                                                                                                                                                        |
| Secrets               | `secrets` gives vault names, grant counts, global scope and modification times. No values, headers or bindings.                                                                | None                                                                                                                                                                                                                                                        |
| Backups               | `backups` gives status, dates, types and sizes when available. No paths or backup contents.                                                                                    | None                                                                                                                                                                                                                                                        |

Other areas list private `golems`, private `routines` (without prompts or webhook credentials), `boards`, `channels` and `sketches`. Follow the existing tools when present for message search, card details, channel threads and plugin records. Their own access rules still apply. The index grants no access to the filesystem, memory bodies, credentials, calendar records, provider accounts or a generic HTTP endpoint.

## Reading Usage

Start with `{"area":"usage","query":{"view":"guide"}}` for the filters alone. To reproduce **Sessions → 30 days → the companion**, use `{"area":"usage","query":{"period":"30d","type":"sessions","golems":["self"]}}`. Resolve other names with `golems` and use exact IDs. Ask for clarification if names collide. An on-screen desktop companion can request the saved usage type, the selected golems for the active connection and the device time zone. Explicit filters take precedence. Without a reply, the defaults are all types, all golems and the gateway zone. The period is transient and starts at 30 days, as on the desktop. State the actual scope with the answer.

- The report uses the same `token_usage` rows, rolling 7-day, 30-day or all-history windows, and type filters as Settings. Sessions includes every non-routine kind. The golem breakdown here only returns selected IDs, while the desktop also lists other golems for its picker.
- The summary compares the preceding equal window where applicable. Compare measured turns, tokens per measured turn and cache composition. A turn with some counters missing may still count as measured. Null means unreported. Total tokens include cache reads and writes. The hit ratio uses cache reads divided by input plus cache reads and writes.
- Peaks group the same UTC hour buckets as the desktop in the requested IANA `timeZone`, using the defaults above. `days` lists days with turns. `day` with a calendar date gives the providers, kinds and largest sessions behind that peak. `hours` returns UTC hours. Raw daily detail remains available when the chart groups long histories into weeks.
- `providers`, `kinds`, `golems`, `days`, `hours` and `sessions` page up to ten entries at a time. Session search, provider, since, sorting and pagination go through the dashboard session query. Pass the snapshot as `upTo` on later pages. Shared golems contribute metrics only. Their session titles and keys are withheld, and text search and title sort require a private selection and an empty vault. Matching or sorting unmasked titles could otherwise disclose a secret fragment.
- Partial boundary days, sparse or missing counts and changes in workload limit comparisons. Describe measured contributors and distinguish hypotheses from evidence. No universal threshold, bill, remaining subscription quota or definitive cause follows from this report.

## Access and lifetime

The gateway attaches `app` for a direct, durable owner turn with a private golem. The companion gets the full index. Other private golems get only `server`, `agents` and `coder`. They cannot use the other companion tools. The gateway rechecks the owner device, sharing and role at use and approval. Routines, channels, cards, delegations, notifications and unattended runs have no settings route. The separate low-latency voice responder and providers without gateway ACP tools cannot use it.

The agent catalog routes Claude, Codex, OpenCode, Antigravity and Vibe through ACP. Both the app hint and the tool require HTTP MCP support in the negotiated capabilities. Isolated initialization checks on this development machine advertised HTTP for Claude Agent ACP 0.101.0, OpenCode 2.2.7 and Antigravity 1.5.28. Vibe 2.13.0 did not advertise it. Codex ACP was unavailable for this check. A different host or version may differ. The standalone Claude CLI provider, Ollama, OpenAI-compatible and echo paths have no companion MCP connection. No automatic provider change occurs.

Only an opted-in desktop message with the companion on screen can return device preferences. A request goes to that message stream once per area, never to the shared event feed. The reply must match the one-time challenge, current owner device, companion and strict area schema within four seconds. The client checks the request, visible companion and active connection again. Closing the stream drops the temporary data. Mobile, other clients and older desktops can still access gateway areas when eligible. An absent local reply is reported as unavailable. Changing local preferences stays in the client.

The application sends no settings snapshot or action catalog in the default prompt. Reads are bounded, fenced as data and filtered for known vault values. A turn must read the area before proposing a change. Up to five distinct proposals can wait for separate high-risk, one-time owner decisions, even in autonomous mode. The gateway closes the route after generation and rechecks rights and the target before applying a decision. A new turn must rediscover the area. Normal chat history and the provider's own session may still contain previous answers or tool results.

The integration tests in `apps/gateway/src/companion-mcp.test.ts` exercise the HTTP chat, MCP and approval routes against temporary databases and a simulated ACP provider. They verify the contract and the instructions the model receives. A live provider's choice of tools still depends on that model.
