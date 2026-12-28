![Fauve — Tes agents IA ont du caractère](assets/brand/fauve-banner.jpg)

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>Français</strong>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#démarrage-rapide">Démarrage rapide</a> · <a href="#fonctionnalités">Fonctionnalités</a> · <a href="docs/reference.md">Documentation</a>
</p>

**Fauve réunit tes agents IA dans un espace de travail que tu héberges chez toi.** Pilote tes projets, prépare tes prochaines escapades et retrouve tes rendez-vous pro et perso dans le même agenda.

## Démarrage rapide

Colle la commande qui correspond à ton système dans un terminal. L’[assistant](docs/reference.md#install) installe Fauve dans `~/fauve` et ajoute Node.js et pnpm si nécessaire.

**Windows · PowerShell**

```powershell
Invoke-RestMethod https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.ps1 | Invoke-Expression
```

**macOS ou Linux · Terminal**

```sh
curl -fsSL https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/install.sh | sh
```

Si macOS te propose les [outils en ligne de commande d’Apple](docs/reference.md#requirements), choisis **Installer**, puis reviens au terminal une fois l’installation terminée.

Choisis un rôle dans la fenêtre de configuration qui s’ouvre dans ton navigateur.

- **Client uniquement** installe Fauve Client sur cet ordinateur. Colle le lien d’appairage de ta gateway ou saisis son adresse HTTPS et le code à usage unique.
- **Gateway uniquement** exécute tes golems ici et héberge l’application web.
- **Gateway + client** exécute tes golems ici et compile aussi l’application de bureau.

Les deux options avec l’application de bureau nécessitent [Rust et les outils de compilation](docs/reference.md#requirements). Sans écran, tu retrouves les mêmes choix dans le terminal.

**Pour une nouvelle gateway**

1. Choisis **Gateway uniquement**, puis clique sur **Installer**. Sous Windows ou Linux sans systemd, garde le terminal ouvert.
2. [Ouvre Fauve](http://127.0.0.1:4937), clique sur **Se connecter**, puis sur **Façonner mon golem**.
3. À l’étape **Connecte tes agents**, ajoute les agents de ton choix et choisis celui à utiliser par défaut. Si tu préfères commencer sans agent, clique sur **Plus tard**.

Lier tes agents à Fauve est gratuit. Ton fournisseur peut facturer l’utilisation de ses modèles.

Si Fauve répète tes messages ou si tu veux ajouter d’autres agents, ouvre **Paramètres → Ce serveur → Agents → Connecte tes agents**.

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/home.fr.mobile.jpg">
  <img src="assets/brand/tour/home.fr.jpg" alt="Accueil de Fauve avec Le Fat Chaton et une question sur la démo des projets Atlas et Studio prête à envoyer.">
</picture>

_L’accueil de Fauve avec Le Fat Chaton. Les captures d’écran utilisent des données de démonstration._

## Fonctionnalités

Passe un vendredi avec **Le Fat Chaton**, la mascotte de Fauve. Au programme, deux projets à suivre, une démo à 15 h et un train à prendre à 17 h 30.

[Au travail](#au-travail) · [Côté perso](#côté-perso) · [Un agenda pour les deux](#un-agenda-pour-les-deux)

### Au travail

<picture>
  <source media="(max-width: 650px)" srcset="assets/brand/tour/projects.fr.mobile.jpg">
  <img src="assets/brand/tour/projects.fr.jpg" alt="Le Fat Chaton devant son ordinateur. Il reste à tester le paiement sur Atlas. La page d’accueil de Studio est en ligne.">
</picture>

> **Toi** · « On est prêts pour la démo ? Fais-moi un point rapide sur les deux projets. »
>
> **Le Fat Chaton** · « La page d’accueil de Studio est en ligne. Sur Atlas, il reste le paiement mobile à tester. Pixel s’en charge. Plume a préparé le mail de lancement, tu peux le relire. »

- **Organise tes projets.** Crée un tableau pour Atlas et un autre pour Studio. Filtre les cartes par étiquette, ouvre le canal du projet ou transforme ton croquis du parcours d’achat en schéma Mermaid.
- **Répartis le travail.** Confie le test à Pixel et fais dépendre la carte « Lancement » de son résultat. Lance les cartes prêtes en parallèle et retrouve le compte rendu de chaque agent sur sa carte.
- **Avance sur plusieurs sujets.** Demande un plan de démo pendant que Pixel attend de savoir quel téléphone tester. Réponds au message d’origine pour reprendre le bon fil. Tu peux activer jusqu’à 12 [sessions parallèles](docs/reference.md#parallel-sessions) par agent.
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

> **Toi** · « Compare ces deux balades. Je veux y aller en train et garder du temps pour me baigner. »
>
> **Le Fat Chaton** · « Je vote pour le tour des lacs. La boucle de 42 km part de la gare et passe par le ponton. Les crêtes, c’est 26 km de plus et deux belles montées. Avec les lacs, on a le temps de se baigner. Et de faire la sieste. »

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

> **Toi** · « Mon train part à 17 h 30. Qu’est-ce que j’ai le temps de boucler avant de partir ? »
>
> **Le Fat Chaton** · « La démo finit à 16 h. Tu as une demi-heure pour les dernières questions. À 16 h 30, je te prépare les priorités de lundi et je te rappelle de filer à la gare. »

- **Réunis tes calendriers.** Active **Agenda Fauve** pour voir la démo et le train côte à côte. Crée des événements locaux ou, si tu héberges Fauve sur un Mac, sélectionne tes calendriers pro et perso dans Calendrier Apple.
- **Automatise ton départ.** Sur la fiche du train, ouvre **Rappel et actions**. Une heure avant le départ, reçois une notification et lance la routine de bilan d’un agent privé. Tu peux aussi déclencher une action sur une fiche de plugin.
- **Programme des routines.** Programme un point chaque matin de semaine ou une veille discrète qui t’écrit seulement si tu dois intervenir. Réponds au bilan dans la conversation du compagnon pour creuser un sujet.
- **Garde le fil en déplacement.** [Associe ton téléphone](docs/reference.md#open-the-host-from-a-phone-or-any-browser) pour retrouver le bilan dans le train. Tu peux aussi appeler ton agent et suivre la transcription en direct.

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
