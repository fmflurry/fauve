![Fauve — Tes agents IA ont du caractère](assets/brand/fauve-banner.jpg)

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>Français</strong>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#démarrage-rapide">Démarrage rapide</a> · <a href="#agents-acp-compatibles">Agents ACP</a> · <a href="#fonctionnalités">Fonctionnalités</a> · <a href="docs/reference.md">Documentation</a> · <a href="CHANGELOG.md">Historique des versions</a>
</p>

**Fauve réunit tes agents IA dans un espace de travail que tu héberges chez toi.** Pilote tes projets, prépare tes prochaines escapades et retrouve tes rendez-vous pro et perso dans le même agenda.

## Démarrage rapide

Pour te connecter à une gateway existante, colle la commande qui correspond à ton système dans un terminal. Elle télécharge, vérifie et ouvre **Fauve Client**. Pas besoin de Git, de Node.js ni de Rust.

**Windows · PowerShell**

```powershell
Invoke-RestMethod https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.ps1 | Invoke-Expression
```

**macOS ou Linux · Terminal**

```sh
curl -fsSL https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.sh | sh
```

Sur la gateway, ouvre **Paramètres → Ce serveur → Appairer un appareil → Appairer un ordinateur**. Colle le lien d’appairage dans Fauve Client ou saisis l’adresse HTTPS et le code à usage unique.

Le [client précompilé](docs/reference.md#install) fonctionne sous Windows x64, macOS sur Intel ou Apple Silicon et Linux x64.

**Pour une nouvelle gateway**

1. Lance la [commande d’installation de la gateway](docs/reference.md#install-a-gateway) sur l’ordinateur qui hébergera tes agents. Elle démarre ensuite toute seule à l’ouverture de session. Sous Linux sans systemd, garde le terminal ouvert.
2. [Ouvre Fauve](http://127.0.0.1:4937), clique sur **Se connecter**, puis sur **Créer mon agent**.
3. À l’étape **Connecte tes agents**, ajoute les agents de ton choix et choisis celui à utiliser par défaut. Si tu préfères commencer sans agent, clique sur **Plus tard**.

Sur une nouvelle gateway, le mode **Autonome** est activé. Les agents peuvent agir sans te demander d’approbation et mener jusqu’à trois sessions en parallèle chacun. Tu peux modifier ces réglages dans **Paramètres → Ce serveur → Comportement et approbations**.

## Agents ACP compatibles

Fauve prend en charge six agents via l’**Agent Client Protocol (ACP)**. Sur la gateway, ouvre **Paramètres → Ce serveur → Agents → Connecte tes agents** pour en installer un ou plusieurs et choisir celui à utiliser par défaut.

| Agent            | Comment le connecter                                                        |
| ---------------- | --------------------------------------------------------------------------- |
| **Claude Code**  | Connecte-toi avec ton compte Claude.                                        |
| **OpenCode**     | Saisis une clé OpenCode Go.                                                 |
| **Codex**        | Connecte-toi avec ChatGPT via l’outil en ligne de commande de Codex.        |
| **Antigravity**  | Connecte-toi depuis Fauve ou lance `agy acp --login` sur la gateway.        |
| **Mistral Vibe** | Connecte-toi sur la page de Mistral ou lance `vibe --setup` sur la gateway. |
| **Grok**         | Confirme le code sur la page de xAI, puis reviens dans Fauve pour terminer. |

Mets à jour les clients appairés avant de choisir Grok par défaut sur le serveur.

Pour ajouter un autre agent ACP au catalogue, indique le chemin de son exécutable dans `FAUVE_ACP_COMMAND` sur la gateway. Pour en faire le [fournisseur par défaut de la gateway](docs/reference.md#architecture), définis aussi `FAUVE_PROVIDER=acp`.

Si Fauve répète tes messages, connecte un agent et choisis-le par défaut. Lier tes agents à Fauve est gratuit. Ton fournisseur peut facturer l’utilisation de ses modèles.

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/home.fr.mobile.jpg">
  <img src="assets/brand/tour/home.fr.jpg" alt="Accueil de Fauve avec Le Fat Chaton et une question sur la démo des projets Atlas et Studio prête à envoyer.">
</picture>

_L’accueil de Fauve avec Le Fat Chaton. Les captures d’écran utilisent des données de démonstration._

## Fonctionnalités

Passe un vendredi avec **Le Fat Chaton**, la mascotte de Fauve. Au programme, deux projets à suivre, une démo à 15 h et un train à prendre à 17 h 30.

Le Fat Chaton ouvre un livre pour lire et tape sur son ordinateur quand il traite une photo. Si un autre agent prend le relais, son nom apparaît aussitôt. Les messages d’attente répétés se regroupent dans une seule ligne que tu peux déplier.

Ton agent peut adapter ses **réponses interactives** à ta question. Dans Fauve, tu peux filtrer les tâches, explorer une carte et ajuster ton heure de départ directement dans la conversation.

[Au travail](#au-travail) · [Côté perso](#côté-perso) · [Un agenda pour les deux](#un-agenda-pour-les-deux)

### Au travail

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/projects.fr.mobile.jpg">
  <img src="assets/brand/tour/projects.fr.jpg" alt="Le Fat Chaton devant son ordinateur. Il reste à tester le paiement sur Atlas. La page d’accueil de Studio est en ligne.">
</picture>

> **Toi** · « Où en sont Atlas et Studio pour la démo de 15 h ? »

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/briefing.fr.mobile.jpg">
  <img src="assets/brand/tour/briefing.fr.jpg" alt="Le tableau du Fat Chaton indique que la page d’accueil de Studio est en ligne. Pixel doit encore tester le paiement mobile. Le mail de Plume est prêt à relire.">
</picture>

Choisis **À faire** pour masquer les tâches terminées. Pour relire le brouillon de Plume, demande-le au Fat Chaton en cliquant sur **Voir le mail de lancement**.

- **Organise tes projets.** Crée un tableau pour Atlas et un autre pour Studio. Filtre les cartes par étiquette, ouvre le canal du projet ou transforme ton croquis du parcours d’achat en schéma Mermaid.
- **Répartis le travail.** Confie le test à Pixel et fais dépendre la carte « Lancement » de son résultat. Lance les cartes prêtes en parallèle et retrouve le compte rendu de chaque agent sur sa carte.
- **Suis un correctif sur plusieurs dépôts.** Lie les pull requests de l’application et de la gateway à une même carte. Si ton tableau exige leur fusion, la carte reste en revue jusqu’à ce que [GitHub confirme les deux fusions](docs/reference.md#checking-board-pull-requests).
- **Avance sur plusieurs sujets.** Demande un plan de démo pendant que Pixel attend de savoir quel téléphone tester. Réponds au message d’origine pour reprendre le bon fil. Tu peux relever la limite à 12 [sessions parallèles](docs/reference.md#parallel-sessions) par agent.
- **Approuve depuis ton téléphone.** Quand un agent te demande une autorisation, réponds depuis l’un de tes appareils appairés. La demande disparaît partout dès que tu réponds ou qu’elle expire.
- **Répète ta démo.** Si tu actives le contrôle de l’ordinateur, un agent peut enchaîner jusqu’à cinq actions et renvoyer une seule capture d’écran. Chaque action nécessite ton accord. L’agent s’arrête en cas de doute sur la cible ou le résultat.
- **Partage les décisions.** Enregistre « La bêta est sur invitation » dans la mémoire partagée. Les agents qui rédigent la FAQ et le mail de lancement suivent la même règle.

#### Le tableau Atlas

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/board.fr.mobile.jpg">
  <img src="assets/brand/tour/board.fr.jpg" alt="Le tableau Atlas avec le test du paiement mobile confié à Pixel et la préparation de la démo au Fat Chaton.">
</picture>

### Côté perso

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/weekend.fr.mobile.jpg">
  <img src="assets/brand/tour/weekend.fr.jpg" alt="Le Fat Chaton déplie sa carte. Le tour des lacs fait 42 km avec peu de relief, la route des crêtes 68 km avec de fortes pentes.">
</picture>

> **Toi** · « Je viens en train. Quelle balade me laisse le temps de me baigner ? Montre-moi les arrêts sur la carte. »

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/map.fr.mobile.jpg">
  <img src="assets/brand/tour/map.fr.jpg" alt="Le Fat Chaton recommande le tour des lacs de 42 km. La carte indique la gare, le coin pique-nique et le ponton de baignade, à 4 km de la gare.">
</picture>

Passe de **Lacs** à **Crêtes** pour comparer les arrêts. Touche un point pour voir les détails ou déplie la liste sous la carte. Le point bleu indique le ponton de baignade, à seulement 4 km de la gare.

_Parcours et arrêts fictifs. Carte © [contributeurs d’OpenStreetMap](https://www.openstreetmap.org/copyright)._

- **Mène tes recherches.** Depuis la [barre latérale de Chrome ou Firefox](apps/browser-extension/README.md), envoie les pages des parcours à Tab Pilot. Demande-lui de comparer les distances, le relief et l’accès en train, avec les liens vers ses sources.
- **Reprends une idée.** Mets le comparatif de côté. Ouvre un fil à partir de ce message pour vérifier comment réserver une place vélo sans perdre ta sélection de parcours.
- **Crée tes propres collections sans coder.** Décris un [carnet de balades](docs/examples/bike-trips.fr.plugin.json), un livre de recettes ou une liste de lectures. Essaie le plugin, adapte ses champs et choisis les agents qui pourront le remplir.
- **Prépare le pique-nique.** Ajoute les ingrédients dans le chat. Ouvre Shopping List sur ton téléphone et coche les articles au fil des rayons en mode magasin.

#### Le carnet Sorties à vélo

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/rides.fr.mobile.jpg">
  <img src="assets/brand/tour/rides.fr.jpg" alt="Dans Sorties à vélo, la fiche du tour des lacs indique une boucle de 42 km avec peu de relief et une gare à proximité.">
</picture>

Copie le [modèle Sorties à vélo](docs/examples/bike-trips.fr.plugin.json). Ouvre **Plugins → Créer un plugin → Manuel → Importer ou coller du JSON** et colle le contenu. Choisis **Créer un aperçu**, puis **Installer le plugin**. Ton carnet démarre vide, prêt à recevoir tes propres parcours.

### Un agenda pour les deux

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/calendar.fr.mobile.jpg">
  <img src="assets/brand/tour/calendar.fr.jpg" alt="Le Fat Chaton prépare le vendredi après-midi. Démo Atlas à 15 h, bilan et rappel à 16 h 30, train pour les lacs à 17 h 30.">
</picture>

> **Toi** · « Mon train part à 17 h 30. Combien de temps me reste-t-il après la démo ? »

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/departure.fr.mobile.jpg">
  <img src="assets/brand/tour/departure.fr.jpg" alt="La démo finit à 16 h. Avec 60 minutes pour prendre le train, il reste 30 minutes pour les dernières questions. Le bouton propose un rappel à 16 h 30.">
</picture>

Tu veux dix minutes de marge en plus ? Déplace le curseur jusqu’à **70 minutes**. Le bouton propose alors un rappel à **16 h 20**. Choisis si tu veux inclure les priorités de lundi, puis appuie sur le bouton pour demander le rappel.

- **Réunis tes calendriers.** Active **Agenda Fauve** pour voir la démo et le train côte à côte. Crée des événements locaux ou, si tu héberges Fauve sur un Mac, sélectionne tes calendriers pro et perso dans Calendrier Apple.
- **Automatise ton départ.** Sur la fiche du train, ouvre **Rappel et actions**. Une heure avant le départ, reçois une notification et lance la routine de bilan d’un agent privé. Tu peux aussi déclencher une action sur une fiche de plugin.
- **Programme des routines.** Donne accès à ton agenda à un agent privé et programme un point chaque matin de semaine avec ta première réunion et ton train du retour. Tu peux aussi lancer une veille discrète qui t’écrit seulement si tu dois intervenir. Réponds au bilan dans la conversation du compagnon pour creuser un sujet.
- **Garde le fil en déplacement.** [Associe ton téléphone](docs/reference.md#open-the-host-from-a-phone-or-any-browser) pour retrouver le bilan dans le train. Quand tu dictes ta réponse, le texte apparaît à chaque pause. Laisse le champ vide pour appeler ton agent et suivre la transcription en direct.

#### Le vendredi dans Agenda Fauve

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/agenda.fr.mobile.jpg">
  <img src="assets/brand/tour/agenda.fr.jpg" alt="Agenda Fauve affiche la démo de 15 h, le train de 17 h 30 et le rappel programmé une heure avant le départ.">
</picture>

Active le planificateur sur l’hôte et les notifications sur l’appareil qui doit les recevoir. Pour qu’un agent compatible puisse consulter ou modifier tes événements en conversation privée, [autorise son accès à l’agenda](docs/plugins.md#activer-agenda-fauve).

## À toi de jouer

Choisis l’une des neuf mascottes, dont **Le Fat Chaton**, et personnalise ses couleurs, sa silhouette, ses oreilles et sa queue. Donne à chaque agent un rôle, un modèle et les outils dont il a besoin.

Fauve conserve les conversations et les réglages dans une base SQLite sur ta machine. Si tu choisis un modèle distant, tes requêtes sont envoyées à son fournisseur. Les outils disponibles dépendent de ta configuration.

[Guide d’installation](docs/reference.md#install) · [Plugins](docs/plugins.md) · [Développement](docs/reference.md#checks) · [Licence MIT](LICENSE)
