[![Fauve. A lynx, Le Fat Chaton and a black panther.](assets/brand/fauve-banner.jpg)](assets/brand/atelier-fauve.zip?raw=1)

<p align="center">
  <strong><a href="assets/brand/atelier-fauve.zip?raw=1">Download the 3D workshop</a></strong> ·
  <a href="#run-fauve">Run Fauve</a> ·
  <a href="docs/reference.md">Documentation</a> ·
  <a href="README.md" lang="fr">Français</a>
</p>

**Fauve lets you host your own team of AI assistants.** Give each one a face, a role and a way of speaking. Pick up conversations and tasks on your computer or phone.

Picture a lynx putting together your morning briefing, a panther reviewing your code and a round orange kitten helping you write. You choose the model and tools each companion can use.

## Meet your first companion

[![Fauve’s editor showing Le Fat Chaton and the nine presets](assets/brand/atelier.jpg)](assets/brand/atelier-fauve.zip?raw=1)

**[Try the offline workshop](assets/brand/atelier-fauve.zip?raw=1)** · Unzip the file and open `Fauve.html` in a browser with WebGL 2. Spin your companion around, change its shape and export a transparent PNG. The standalone workshop is in French and needs no account or API key. To chat, run the full app.

Start with [one of nine presets](assets/brand/fauve.jpg). Give a black panther lynx ears, a snow leopard’s tail and the belly of **Le Fat Chaton**, our nod to Mistral AI’s Le Chat. In the app, save your creations under **Presets** to keep their looks and personalities together.

## A day with Fauve

- **In the morning**, schedule a routine to prepare your briefing and read it in your companion’s conversation.
- **On a project**, bring agents into a channel, assign tasks on a board and follow their progress.
- **Away from your desk**, pick up the same conversation on your phone. You can approve or decline pending actions from a paired device.

## Run Fauve

The web app needs **Node.js 22.22.3** or a [compatible version](package.json) and **pnpm 10.33.4**. Clone the repository and run these commands from its root on macOS or Linux.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

Once the build finishes, open **[127.0.0.1:4937](http://127.0.0.1:4937)**. Click **Connect**, then **Shape my golem**. Choose a feline, give it a name and wake it up.

The `echo` provider repeats your messages. To try an action without configuring a model, send this command in the chat.

```text
/do write_file notes/bonjour.txt Salut de Fauve
```

Fauve asks before writing the file in your companion’s sandbox. Choose **Approve once** or **Deny**.

<details>
<summary>See Moka’s approval request in the French interface</summary>

![Moka requests permission to create notes/bonjour.txt](assets/brand/approval.jpg)

</details>

### Connect an AI model

If you already have Ollama running locally with `llama3.2`, stop the gateway with Ctrl+C and restart it with these settings.

```sh
FAUVE_PROVIDER=ollama FAUVE_OLLAMA_MODEL=llama3.2 pnpm dev:gateway
```

You can also use Claude Code, an OpenAI-compatible API or an ACP agent. Available tools depend on the provider. See the [example configuration](.env.example) and [setup guide](docs/reference.md).

**Where does your data go?** The gateway stores conversations and settings in SQLite on the host. Requests to remote providers leave that machine. Keep credentials and backups out of version control.

## Under the hood

Angular powers the web interface and Three.js animates the companions. The TypeScript gateway also serves the Tauri desktop app, the Expo mobile client and the [browser extension](apps/browser-extension/README.md).

[Architecture and installation](docs/reference.md#architecture) · [Connect a phone](docs/reference.md#open-the-host-from-a-phone-or-any-browser) · [Plugins](docs/plugins.md) · [Companion settings](docs/companion-settings.md)

<details>
<summary><strong>Contribute</strong></summary>

For live reload, run `FAUVE_PROVIDER=echo pnpm dev:host` and open [127.0.0.1:4200](http://127.0.0.1:4200). Gateway tests that drive a browser require Chromium.

```sh
pnpm --filter @fauve/gateway exec patchright install chromium
pnpm version:check
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

For bug reports, open an issue with reproduction steps, your operating system and your browser. Remove credentials and private conversations from screenshots.

</details>

Fauve is available under the [MIT license](LICENSE).
