![Fauve — Your AI agents, in one place](assets/brand/fauve-banner.en.jpg)

<p align="center">
  <strong>English</strong> · <a href="README.fr.md" lang="fr">Français</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#quick-start">Quick start</a> · <a href="#supported-acp-agents">ACP agents</a> · <a href="#features">Features</a> · <a href="docs/reference.md">Docs</a> · <a href="CHANGELOG.md">Changelog</a>
</p>

**Fauve is a self-hosted workspace for your AI agents.** Coordinate projects, research your next trip and bring work and personal plans together in one calendar.

## Quick start

To connect to an existing gateway, paste one command into a terminal. It downloads, verifies and opens **Fauve Client**. No Git, Node.js or Rust is needed.

**Windows · PowerShell**

```powershell
Invoke-RestMethod https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.ps1 | Invoke-Expression
```

**macOS or Linux · Terminal**

```sh
curl -fsSL https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.sh | sh
```

On the gateway, go to **Settings → This server → Pair a device → Pair a computer**. Paste the pairing link into Fauve Client, or enter the HTTPS address and one-time code.

The [prebuilt client](docs/reference.md#install) supports Windows x64, macOS on Intel or Apple Silicon, and Linux x64.

**For a new gateway**

1. Run the [gateway command](docs/reference.md#install-a-gateway) on the computer that will host your agents. It then starts by itself when you sign in. On Linux without systemd, keep the terminal open.
2. [Open Fauve](http://127.0.0.1:4937), click **Connect**, then choose **Create my agent**.
3. At **Connect your agents**, add the agents you want and choose a default. To start without an agent, select **Later**.

New gateways enable **Autonomous** mode by default. Each agent can act without asking for approval and run up to three sessions in parallel. You can change both settings in **Settings → This server → Behaviour & approvals**.

## Supported ACP agents

Fauve connects to six agents through the **Agent Client Protocol (ACP)**. Open **Settings → This server → Agents → Connect your agents** on the gateway to install one or more and choose a default.

| Agent            | How to connect                                                           |
| ---------------- | ------------------------------------------------------------------------ |
| **Claude Code**  | Sign in with your Claude account.                                        |
| **OpenCode**     | Enter an OpenCode Go key.                                                |
| **Codex**        | Sign in with ChatGPT through the Codex CLI.                              |
| **Antigravity**  | Sign in from Fauve or run `agy acp --login` on the gateway.              |
| **Mistral Vibe** | Sign in on the Mistral page or run `vibe --setup` on the gateway.        |
| **Grok**         | Confirm the device code on the xAI page, then return to Fauve to finish. |

Update paired clients before making Grok the server default.

To add another ACP agent to the catalog, set `FAUVE_ACP_COMMAND` to its executable on the gateway. To use it as the [gateway’s default provider](docs/reference.md#architecture), also set `FAUVE_PROVIDER=acp`.

If Fauve repeats your messages, connect an agent and choose it as the default. Connecting agents is free. Your provider may charge for model usage.

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/home.en.mobile.jpg">
  <img src="assets/brand/tour/home.en.jpg" alt="Fauve’s home screen with Le Fat Chaton and a question about the Atlas and Studio demo ready to send.">
</picture>

_Fauve’s home screen with Le Fat Chaton. All screenshots use sample data._

## Features

Spend a Friday with **Le Fat Chaton**, Fauve’s mascot. You have two projects to juggle, a demo at 3 and a train to catch at 5:30.

Watch Le Fat Chaton open a book to read or type on a laptop while processing a photo. When another agent takes over, you see who received the task. Repeated waiting messages share one expandable status.

Your agent can tailor **interactive replies** to your question. In Fauve, you can filter tasks, explore a map and adjust a departure time right in the chat.

[At work](#at-work) · [Off the clock](#off-the-clock) · [One calendar for both](#one-calendar-for-both)

### At work

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/projects.en.mobile.jpg">
  <img src="assets/brand/tour/projects.en.jpg" alt="Le Fat Chaton at his laptop. The morning briefing shows one checkout test left on Atlas and the new Studio homepage live.">
</picture>

> **You** · “Are Atlas and Studio ready for the demo at 3?”

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/briefing.en.mobile.jpg">
  <img src="assets/brand/tour/briefing.en.jpg" alt="Le Fat Chaton’s task table shows Studio’s homepage live, Pixel’s mobile checkout test pending and Plume’s launch email ready for review.">
</picture>

Choose **Still to do** to hide finished work. Tap **Show me the launch email** to ask Le Fat Chaton for Plume’s draft.

- **Organize each project.** Give Atlas and Studio their own boards. Filter by tag, open the project channel or turn a sketch of the checkout flow into a Mermaid diagram.
- **Delegate a sequence of tasks.** Assign the test to Pixel and make the launch card depend on it. Run the ready cards together and review each agent’s report on its card.
- **Track a fix across repositories.** Link the app and gateway pull requests to one card. On boards that require merges, the card stays in Review until [GitHub confirms both merges](docs/reference.md#checking-board-pull-requests).
- **Keep conversations moving.** Ask for a demo outline while Pixel waits to hear which phone to test. Reply to the original question to pick up that thread. You can raise the limit to 12 [parallel sessions](docs/reference.md#parallel-sessions) per agent.
- **Approve from your phone.** When an agent asks for permission, answer on a paired device. The request clears everywhere when you decide or it expires.
- **Walk through a demo.** With computer control enabled, an agent can group up to five actions and return one screenshot. Each action needs approval, and the sequence stops if the target or outcome is unclear.
- **Share decisions.** Keep “The beta is invite-only” in shared memory so the agents writing the FAQ and launch email use the same rule.

#### The Atlas board

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/board.en.mobile.jpg">
  <img src="assets/brand/tour/board.en.jpg" alt="The Atlas board assigns mobile checkout testing to Pixel and demo prep to Le Fat Chaton.">
</picture>

### Off the clock

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/weekend.en.mobile.jpg">
  <img src="assets/brand/tour/weekend.en.jpg" alt="Le Fat Chaton with a trail map. The lakeside ride is 42 km with little climbing. The mountain pass is 68 km with steep climbs.">
</picture>

> **You** · “I’m taking the train. Which ride leaves time for a swim? Show me the stops on a map.”

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/map.en.mobile.jpg">
  <img src="assets/brand/tour/map.en.jpg" alt="Le Fat Chaton recommends the 42 km lakeside ride. The map marks the station, picnic spot and swimming pier. The open pin shows 4 km left to ride back to the train.">
</picture>

Switch between **Lakeside** and **Pass** to compare stops. Tap a pin for details or expand the list below the map. The blue pin marks the swimming pier, just 4 km from the station.

_Sample rides and stops. Map © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)._

- **Research a trip.** Send route pages to Tab Pilot from the [Chrome or Firefox sidebar](apps/browser-extension/README.md). Ask it to compare distances, terrain and rail access, with links back to the sources.
- **Pick up where you left off.** Save the comparison and start a thread from that message to investigate bike reservations. Keep the original route shortlist intact.
- **Build a collection without code.** Describe a [ride journal](docs/examples/bike-trips.plugin.json), recipe box or reading list. Preview the plugin, adjust its fields and choose which agents can add entries.
- **Pack a picnic.** Add picnic supplies in chat, open Shopping List on your phone and check items off in store mode.

#### The Bike trips journal

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/rides.en.mobile.jpg">
  <img src="assets/brand/tour/rides.en.jpg" alt="The Bike trips plugin lists the 42 km lakeside trail, the terrain and the nearest train station.">
</picture>

Copy the [Bike trips template](docs/examples/bike-trips.plugin.json). Open **Plugins → Create a plugin → Manual → Import or paste JSON** and paste it. Select **Create preview**, then **Install plugin**. Your journal starts empty, ready for your own routes.

### One calendar for both

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/calendar.en.mobile.jpg">
  <img src="assets/brand/tour/calendar.en.jpg" alt="Le Fat Chaton plans Friday afternoon with an Atlas demo at 3, a wrap-up and reminder at 4:30, and a train at 5:30.">
</picture>

> **You** · “My train leaves at 5:30. How much time do I have after the demo?”

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/departure.en.mobile.jpg">
  <img src="assets/brand/tour/departure.en.jpg" alt="The demo ends at 4 pm. Allowing 60 minutes to catch the train leaves 30 minutes for follow-ups. The button offers a reminder at 4:30 pm.">
</picture>

Need ten extra minutes to catch the train? Move the slider to **70 minutes** and the reminder button updates to **4:20 pm**. Choose whether to include Monday’s priorities, then tap the button to request the reminder.

- **See the whole day.** Enable **Fauve Calendar** to put the demo and train side by side. Add local events or, on a Mac host, select work and personal calendars from Apple Calendar.
- **Turn an event into a workflow.** On the train event, open **Reminder and actions**. Choose one hour before departure, send a notification and run a private agent’s wrap-up routine. You can also trigger a plugin action.
- **Automate the recurring work.** Give a private agent calendar access and schedule a weekday briefing that includes your first meeting and the train home. You can also run a quiet check that only posts when something needs you. Reply to a report in the companion chat to follow up.
- **Continue on the move.** [Pair your phone](docs/reference.md#open-the-host-from-a-phone-or-any-browser), then open the report on the train. Dictate a reply and watch the words appear as you pause. Leave the field empty to start a call and follow the live transcript.

#### Friday in Fauve Calendar

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/agenda.en.mobile.jpg">
  <img src="assets/brand/tour/agenda.en.jpg" alt="Fauve Calendar shows the 3 pm demo, the 5:30 pm train and a reminder one hour before departure.">
</picture>

Enable scheduling on the host and notifications on the receiving device. To let a compatible agent read or edit events in a private chat, [grant it calendar access](docs/plugins.md#activer-agenda-fauve).

## Make Fauve yours

Pick one of nine mascots, including **Le Fat Chaton**, and customize its colors, build, ears and tail. Give each agent a role, a model and access to the tools it needs.

Fauve stores conversations and settings in SQLite on your host. Requests to remote models go to the provider you choose. Available tools depend on your setup.

[Setup guide](docs/reference.md#install) · [Plugins](docs/plugins.md) · [Development](docs/reference.md#checks) · [MIT license](LICENSE)
