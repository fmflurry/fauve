![Fauve — Tes agents IA ont du caractère](assets/brand/fauve-banner.jpg)

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>Français</strong>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#démarrage-rapide">Démarrage rapide</a> · <a href="#fonctionnalités">Fonctionnalités</a> · <a href="docs/reference.md">Documentation</a>
</p>

**Fauve réunit tes agents IA dans un espace de travail que tu héberges chez toi.** Donne un rôle à chacun, délègue des tâches et retrouve leurs résultats dans une même conversation. Tu peux commencer sur ton ordinateur et valider la suite depuis ton téléphone.

## Démarrage rapide

**Prérequis pour la version web** · [Node.js 22.22.3 ou une version compatible](package.json) et pnpm 10.33.4.

Clone le dépôt ou choisis **Code → Download ZIP** et décompresse l’archive. Sous macOS ou Linux, lance ces commandes dans le dossier du projet.

```sh
pnpm install --frozen-lockfile
FAUVE_PROVIDER=echo pnpm dev:gateway
```

1. Ouvre [127.0.0.1:4937](http://127.0.0.1:4937) et clique sur **Se connecter**.
2. Choisis **Façonner mon golem**, donne un nom à ton premier agent et réveille-le.
3. Envoie un message. Le mode `echo` te le répète pour que tu puisses tester l’application sans clé d’API.

**Pour obtenir des réponses de l’IA**, arrête le serveur avec Ctrl+C puis lance `FAUVE_PROVIDER=ollama pnpm dev:gateway` si Ollama tourne déjà sur ta machine avec `llama3.2`. Tu peux aussi [configurer Claude Code, une API compatible OpenAI ou un agent ACP](.env.example).

## Fonctionnalités

Ton équipe prévoit de sortir une bêta vendredi. Voici comment Fauve peut t’aider à la préparer.

| Fonctionnalité                                                                           | Exemple                                                                                                                 |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Agents et délégation                                                                     | Un agent vérifie la connexion, un autre rédige les notes de version. Moka répartit le travail et t’envoie une synthèse. |
| Mémoire partagée                                                                         | Enregistre « La bêta est sur invitation » pour que tous les agents sachent qui peut s’inscrire.                         |
| Tableaux et canaux                                                                       | Attribue une carte pour tester la connexion sur mobile et discute du correctif dans le canal de la bêta.                |
| Routines planifiées                                                                      | Reçois chaque matin de la semaine un résumé des bugs qui bloquent encore la sortie de vendredi.                         |
| Appels vocaux                                                                            | Demande « Que reste-t-il à tester ? » pendant un appel et suis la réponse dans la transcription en direct.              |
| [Extension de navigateur](apps/browser-extension/README.md)                              | Envoie la page que tu lis à Tab Pilot et demande-lui quelles étapes manquent dans ton guide d’installation.             |
| [Accès depuis le téléphone](docs/reference.md#open-the-host-from-a-phone-or-any-browser) | Reprends la conversation sur ton téléphone et approuve ou refuse une action en attente.                                 |

### Tester une demande d’approbation

Même en mode `echo`, tu peux coller cette commande dans la conversation pour créer une première note de test.

```text
/do write_file notes/beta.md Tester la connexion sur mobile avant vendredi.
```

Choisis **Approuver une fois** pour écrire le fichier dans le dossier isolé de l’agent, ou **Refuser** pour annuler l’opération.

![Moka demande ton accord avant d’écrire la note de test. La carte affiche le chemin du fichier et les choix possibles.](assets/brand/approval.jpg)

Fauve conserve les conversations et les réglages dans une base SQLite sur ta machine. Si tu choisis un modèle distant, tes requêtes sont envoyées à son fournisseur. Les outils disponibles dépendent de ta configuration.

[Guide d’installation](docs/reference.md) · [Plugins](docs/plugins.md) · [Développement](docs/reference.md#checks) · [Licence MIT](LICENSE)
