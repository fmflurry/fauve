# Fauve

Fauve is a self-hosted assistant with a team of customizable companions. One gateway stores conversations and settings in SQLite. The browser, desktop shell, mobile app and browser extension connect to that gateway.

![Nine stone companions, including Le Fat Chaton](assets/brand/fauve.jpg)

## Try it locally

Use Node.js 22.22.3 or a compatible version listed in [package.json](package.json), and pnpm 10.33.4. From the project root, run the following commands in a terminal.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

Open [the local app](http://127.0.0.1:4937). In echo mode the gateway repeats your message, so you can test the conversation flow without model credentials. Stop the process with Ctrl+C. To edit the Angular interface with live reload, use `FAUVE_PROVIDER=echo pnpm dev:host` and open [the development server](http://127.0.0.1:4200).

## Choose a companion

The editor starts with a lynx. Choose one of nine built-in looks in **Body** or **Presets**. Try **Le Fat Chaton**, a round orange kitten with pixel stripes, cream paws and a glowing heart. Its sunset colors are a nod to Mistral AI's Le Chat.

A preset is a starting point. Give a black panther a round belly, lynx ears and a snow leopard's tail. Mix six body shapes, five ear styles, five tails, four cheek styles and nine coat patterns. Pick your own colors for the coat, paws, eyes and moss. You can also change the crown, stone, gaze, chest mark and aura. **Restore preset** resets the look while keeping the companion's name and personality. **Classic golem** brings back the original stone body.

Save a named version under **Presets** to reuse it later. The web and desktop apps use Three.js for the live preview. The mobile app and small avatars use [rendered portraits](apps/desktop/public/fauves) for the original looks and vector drawings for customized ones.

## Configuration

- Read [the setup guide](docs/reference.md) for providers, pairing, the CLI, desktop packaging and backups.
- See [the example environment](.env.example) for gateway options. Keep credentials, databases, private files and backups outside version control.
- The [browser extension](apps/browser-extension/README.md) connects to your gateway. See [the plugin guide](docs/plugins.md) and [companion settings](docs/companion-settings.md) for additional integrations.

This checkout ships without an upstream repository or desktop update feed. Running from source requires neither. To distribute updates, configure a release repository and your own signing keys.

## Development

```sh
pnpm version:check
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

The native shell uses Rust and Tauri. Build the web app before checking the shell. The gateway tests that launch a browser require Chromium, which you can install with `pnpm --filter @fauve/gateway exec patchright install chromium`.

## License

[MIT](LICENSE)
