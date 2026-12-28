![Fauve — Tes agents IA ont du caractère](assets/brand/fauve-banner.jpg)

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>Français</strong>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#démarrage-rapide">Démarrage rapide</a> · <a href="#fonctionnalités">Fonctionnalités</a> · <a href="docs/reference.md">Documentation</a>
</p>

**Fauve réunit tes agents IA dans un espace de travail que tu héberges chez toi.** Donne un rôle à chacun, délègue des tâches et retrouve leurs résultats dans une même conversation. Tu peux commencer sur ton ordinateur et valider la suite depuis ton téléphone.

## Démarrage rapide

Sur **macOS ou Linux**, il te faut Git et une [version compatible de Node.js](docs/reference.md#requirements).

Choisis **Code → Download ZIP** et décompresse l’archive là où tu veux garder Fauve. Ouvre un terminal dans le dossier décompressé et lance l’[assistant d’installation](docs/reference.md#install).

```sh
sh scripts/install.sh
```

1. Pour la version web, appuie sur **Entrée** pour choisir **Gateway only**, puis laisse-toi guider.
2. [Ouvre Fauve](http://127.0.0.1:4937), clique sur **Se connecter**, puis sur **Façonner mon golem** pour créer ton premier agent.

Si Fauve répète tes messages, ouvre **Paramètres → Ce serveur → Agents** pour installer un agent IA.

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

### Approuver une modification de fichier

Moka veut ajouter « Tester la connexion sur mobile » à `notes/beta.md`. Choisis **Approuver une fois** pour écrire dans le dossier isolé de l’agent, ou **Refuser** pour laisser le fichier intact.

![Moka demande ton accord avant d’écrire la note de test. La carte affiche le chemin du fichier et les choix possibles.](assets/brand/approval.jpg)

Fauve conserve les conversations et les réglages dans une base SQLite sur ta machine. Si tu choisis un modèle distant, tes requêtes sont envoyées à son fournisseur. Les outils disponibles dépendent de ta configuration.

[Guide d’installation](docs/reference.md#install) · [Plugins](docs/plugins.md) · [Développement](docs/reference.md#checks) · [Licence MIT](LICENSE)
