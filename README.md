[![Fauve. Tes agents IA ont du caractère. Un lynx, Le Fat Chaton et une panthère noire.](assets/brand/fauve-banner.jpg)](assets/brand/atelier-fauve.zip?raw=1)

<p align="center">
  <strong><a href="assets/brand/atelier-fauve.zip?raw=1">Télécharger l’atelier 3D</a></strong> ·
  <a href="#installer-fauve">Installer Fauve</a> ·
  <a href="docs/reference.md">Documentation</a> ·
  <a href="README.en.md" lang="en">English</a>
</p>

**Avec Fauve, tu héberges ta propre équipe d’assistants IA.** Donne à chacun une tête, un rôle et une façon de te parler. Retrouve tes conversations et tes tâches sur ton ordinateur et ton téléphone.

Imagine un lynx qui prépare ta revue de presse du matin, une panthère qui relit ton code et un gros chat roux qui t’aide à écrire. Tu choisis le modèle et les outils de chacun.

## Quel sera ton premier Fauve ?

[![L’éditeur de Fauve en français, avec Le Fat Chaton et les neuf modèles disponibles](assets/brand/atelier.jpg)](assets/brand/atelier-fauve.zip?raw=1)

**[Essaie l’atelier hors ligne](assets/brand/atelier-fauve.zip?raw=1)** · Décompresse le ZIP et ouvre `Fauve.html` dans un navigateur compatible WebGL 2. Fais tourner ton compagnon, change sa silhouette et exporte son portrait en PNG transparent. L’atelier fonctionne sans compte ni clé d’API. Pour discuter avec lui, installe l’application.

Pars d’un des [neuf modèles](assets/brand/fauve.jpg). Donne à une panthère noire des oreilles de lynx, la queue d’une panthère des neiges et le ventre du **Fat Chaton**, notre clin d’œil au Chat de Mistral AI. Dans l’application, enregistre tes créations dans **Préréglages** pour les retrouver avec leur personnalité.

## Une journée avec Fauve

- **Le matin**, programme une routine qui prépare ton briefing. Retrouve le résultat dans la conversation de ton compagnon.
- **Sur un projet**, rassemble tes agents dans un canal, répartis les tâches sur un tableau et suis leur progression.
- **En déplacement**, ouvre la même conversation sur ton téléphone. Quand une action demande ton accord, tu peux l’approuver ou la refuser depuis l’appareil associé.

## Installer Fauve

Pour la version web, utilise **Node.js 22.22.3** ou une [version compatible](package.json) et **pnpm 10.33.4**. Clone le dépôt, ouvre un terminal à sa racine et lance ces deux commandes sous macOS ou Linux.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

Une fois la compilation terminée, ouvre **[127.0.0.1:4937](http://127.0.0.1:4937)**. Clique sur **Se connecter**, puis sur **Façonner mon golem**. Choisis un félin, donne-lui un nom et réveille-le.

Le mode `echo` répète tes messages. Pour tester une action sans brancher de modèle, envoie cette commande dans la conversation.

```text
/do write_file notes/bonjour.txt Salut de Fauve
```

Fauve te demande ton accord avant d’écrire le fichier dans le dossier isolé du compagnon. Choisis **Approuver une fois** ou **Refuser**.

<details>
<summary>Voir la demande d’approbation de Moka</summary>

![Moka demande la permission de créer notes/bonjour.txt](assets/brand/approval.jpg)

</details>

### Passer à un modèle IA

Si Ollama tourne déjà sur ta machine avec le modèle `llama3.2`, arrête le serveur avec Ctrl+C puis relance-le ainsi.

```sh
FAUVE_PROVIDER=ollama FAUVE_OLLAMA_MODEL=llama3.2 pnpm dev:gateway
```

Tu peux aussi utiliser Claude Code, une API compatible OpenAI ou un agent via ACP. Les outils disponibles dépendent du fournisseur. Les [options de configuration](.env.example) et le [guide technique](docs/reference.md) détaillent chaque connexion.

**Où vont tes données ?** Le serveur Fauve conserve les conversations et les réglages dans une base SQLite sur la machine qui l’héberge. Si tu choisis un fournisseur distant, les requêtes que tu lui adresses quittent cette machine. Garde tes clés et tes sauvegardes hors du dépôt.

## Sous le capot

L’interface web est écrite en Angular et les compagnons sont animés avec Three.js. Le serveur TypeScript dessert aussi le client de bureau Tauri, le client mobile Expo et l’[extension de navigateur](apps/browser-extension/README.md).

[Architecture et installation](docs/reference.md#architecture) · [Associer un téléphone](docs/reference.md#open-the-host-from-a-phone-or-any-browser) · [Plugins](docs/plugins.md) · [Réglages du compagnon](docs/companion-settings.md)

<details>
<summary><strong>Contribuer au projet</strong></summary>

Pour modifier l’interface avec rechargement automatique, lance `FAUVE_PROVIDER=echo pnpm dev:host` puis ouvre [127.0.0.1:4200](http://127.0.0.1:4200). Les tests du serveur qui pilotent un navigateur ont besoin de Chromium.

```sh
pnpm --filter @fauve/gateway exec patchright install chromium
pnpm version:check
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

Pour signaler un problème, ouvre une issue avec les étapes de reproduction, ton système et ton navigateur. Pense à masquer tes clés et le contenu de tes conversations sur les captures.

</details>

Fauve est distribué sous [licence MIT](LICENSE).
