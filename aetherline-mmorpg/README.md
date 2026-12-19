# Aetherline — La Tour Céleste

MMORPG multijoueur en temps réel qui se joue dans le navigateur. Il s'inspire des « tours à étages » des animes de MMO en réalité virtuelle :
une tour flottante, des étages gardés par des boss, des arts d'épée à enchaîner et une progression collective.
L'univers, les noms et les personnages sont originaux.

## Concept

- **6 races jouables**, choisies à la création du personnage. Chacune a ses bonus, son style de jeu et son apparence :

  | Race | Style | Bonus |
  |---|---|---|
  | Humain | Polyvalent | +10 % d'XP, +10 % de Col |
  | Sylvain | Agile | +12 % de vitesse, -15 % de recharge des arts d'épée, -10 % de PV |
  | Nain des Forges | Robuste | +20 % de PV, +4 DEF, équipement 15 % moins cher, -8 % de vitesse |
  | Draconide | Puissant | +15 % d'attaque, +5 % de PV, -2 DEF, régénération réduite |
  | Félys | Précis | +12 % de chance de critique, critiques ×1,9, +5 % de vitesse, -5 % d'attaque |
  | Ondin | Résilient | Régénération ×2,5, potions +30 %, +5 % de PV, -5 % d'attaque |
- **La tour** : chaque étage a sa ville (zone sûre), ses champs remplis de monstres et une arène tout au nord avec un boss.
- **Progression partagée** : quand un groupe de joueurs bat le boss d'un étage, **la porte vers l'étage suivant s'ouvre pour tout le serveur**. L'avancée est sauvegardée.
- **Arts d'épée** : 5 techniques qui se débloquent aux niveaux 1, 3, 6, 10 et 15. Chacune a un temps de recharge et un **délai post-technique** pendant lequel tu restes figé.
- **Switch !** : si tu frappes un monstre avec un art d'épée moins de 2,5 s après celui d'un autre joueur, tu infliges +50 % de dégâts. Ça récompense le jeu en équipe.
- **Boss** : ils ont une attaque de zone annoncée par un cercle rouge (esquive-la !) et entrent en rage sous 35 % de PV.
- **Groupes** (6 joueurs max) : XP et Col partagés, avec un bonus de 15 % par membre en plus.
- **Économie** : la monnaie s'appelle le Col. On achète des potions et des améliorations d'arme ou d'armure chez le marchand.
- **Mort** : tu perds 10 % de ton XP en cours et 5 % de tes Col, puis tu réapparais en ville.

## Lancer le jeu

Il faut [Node.js](https://nodejs.org) 18 ou plus récent.

```bash
cd aetherline-mmorpg
npm install
npm start
```

Ouvre ensuite **http://localhost:3000**. Pour tester le multijoueur, ouvre plusieurs onglets avec des noms de personnage différents.
Pour jouer avec des amis sur le même réseau local, ils ouvrent `http://<ton-ip-locale>:3000`.

Variables d'environnement facultatives : `PORT` (3000 par défaut) et `SAVE_FILE` (`data/save.json` par défaut).

## Commandes

| Touche | Action |
|---|---|
| ZQSD / WASD / Flèches | Se déplacer (les deux dispositions de clavier marchent) |
| Souris | Viser |
| Clic gauche / Espace | Coup simple |
| 1 à 5 | Arts d'épée |
| E | Potion |
| B | Boutique (en ville) |
| T | Téléporteur vers les étages ouverts (en ville) |
| Entrée | Chat |
| H | Aide |

Commandes du chat : `/monde <msg>`, `/w <nom> <msg>`, `/g <msg>` (groupe), `/inviter <nom>`, `/accepter`, `/quitter`, `/qui`, `/stats`, `/aide`.

## Architecture

```
aetherline-mmorpg/
├── server/
│   ├── server.js    # HTTP (fichiers statiques) + WebSocket, connexion, anti-flood
│   ├── game.js      # Moteur faisant autorité : boucle à 20 Hz, IA, combat, XP, groupes, chat
│   ├── map.js       # Génération procédurale déterministe des étages + collisions
│   ├── data.js      # Données : arts d'épée, équipements, monstres, boss, étages
│   └── storage.js   # Comptes (mot de passe haché avec scrypt) et sauvegarde JSON
└── public/
    ├── index.html   # Écran de connexion, chat, panneaux
    ├── style.css
    └── client.js    # Rendu Canvas 2D, prédiction locale, interpolation, HUD, effets
```

- **Le serveur fait autorité** : le client n'envoie que des intentions (direction, art d'épée, achat…). Le serveur calcule tout le reste (positions, dégâts, butin), donc il est difficile de tricher.
- **Fluidité réseau** : ton personnage est prédit localement, puis corrigé en douceur par le serveur. Les autres joueurs et les monstres sont interpolés avec 100 ms de décalage.
- **Sauvegarde** : un fichier JSON écrit toutes les 30 s, à chaque déconnexion et à l'arrêt du serveur (Ctrl+C).

## Étendre le jeu

Tout le contenu se trouve dans `server/data.js` :

- **Ajouter ou équilibrer une race** : modifie `RACES`. `mods` règle les bonus, `look` les couleurs et le trait visuel (`elf`, `dwarf`, `horns`, `cat`, `fins` ou `none`). L'écran de création se met à jour tout seul.
- **Ajouter un étage** : ajoute une entrée `6: { name, town, monsters: [...], seed, theme }` dans `FLOORS` et un boss `6: {...}` dans `BOSSES`. La carte est générée automatiquement à partir du `seed`. Pense aussi à ajouter le nom dans `renderTele()` de `public/client.js`.
- **Ajouter un monstre** : crée une entrée dans `MONSTERS`. Pour l'apparence, `shape` accepte boar, wolf, wasp, golem, skeleton, beetle, lizard, wisp, knight ou drake.
- **Ajouter un art d'épée** : crée une entrée dans `SKILLS` (multiplicateur, nombre de coups, portée, angle, recharge, délai, `dash` en option), puis associe-lui une touche dans `client.js`.

## Pistes pour la suite

- Base de données (SQLite ou PostgreSQL) à la place du fichier JSON
- Inventaire et butin d'objets, artisanat (forgeron)
- Duels JcJ consentis, guildes, échanges entre joueurs
- Quêtes de PNJ, donjons instanciés par groupe
- Sprites dessinés ou en pixel art, sons et musiques
- Rendu en 3D (Three.js / Babylon.js) en gardant le même serveur
- Gestion de l'intérêt réseau (n'envoyer que les entités proches) pour accueillir des centaines de joueurs
