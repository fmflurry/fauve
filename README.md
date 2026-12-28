# Fauve

Fauve is a self-hosted assistant with a team of customizable companions. One gateway stores conversations and settings in SQLite. The browser, desktop shell, mobile app and browser extension connect to that gateway.

![Eight stone companions, from the cheetah to the puma](assets/brand/fauve.jpg)

## Try it locally

Use Node.js 22.22.3 or a compatible version listed in [package.json](package.json), and pnpm 10.33.4. From the project root, run the following commands in a terminal.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

Open [the local app](http://127.0.0.1:4937). In echo mode the gateway repeats your message, so you can test the conversation flow without model credentials. Stop the process with Ctrl+C. To edit the Angular interface with live reload, use `FAUVE_PROVIDER=echo pnpm dev:host` and open [the development server](http://127.0.0.1:4200).

## Choose a companion

The companion editor opens with a lynx. In the **Body** step, pick a cheetah, lynx, black panther, tiger, lion, snow leopard, caracal or puma. Each species has its own markings and animation. You can also choose a classic stone shape. Customize the sprout, stone and light before saving.

The desktop and web apps render the companion with Three.js. The mobile app, small avatars and the fallback for devices without WebGL use the species portraits from [apps/desktop/public/fauves](apps/desktop/public/fauves). Portraits show the default palette for each species.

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
