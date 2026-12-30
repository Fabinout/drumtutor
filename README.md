# Laurent : prof de batterie personnel

Application perso pour travailler la batterie tous les jours sur un **Roland TD-4** relié en MIDI/USB (UM-1EX) :
partitions, métronome, notation de la justesse et du décalage de chaque coup, et un coach IA (Claude, Umans) qui
adapte les exercices. Voir le plan complet dans [PLAN.md](PLAN.md).

## Démarrer

Prérequis : Node ≥ 20 et **Chrome ou Edge** (Web MIDI est indispensable).

```bash
npm install
npm run dev        # front sur http://localhost:5173 + serveur local sur 127.0.0.1:8787
npm test           # tests de packages/core
npm run build
```

Écrans :
- `#/moniteur` : **Moniteur MIDI**, pour vérifier que chaque pad du TD-4 envoie la note attendue (et la pédale de charleston en CC4) ;
- `#/partition` : démo alphaTab (groove écrit en alphaTex, lecture avec métronome et décompte) ;
- `#/` : l'écran d'entraînement hérité de drumtutor (fichiers .mid).

## Structure

```
apps/web        front Preact + Vite (Web MIDI, Web Audio, alphaTab)
apps/server     serveur local Fastify (bibliothèque GP, historique, coach IA)
packages/core   logique pure et testée : kit TD-4, décodage MIDI, alphaTex, (bientôt) horloge et scoring
```

## Notation des exercices (alphaTex)

`drumTex()` dans `packages/core` produit une partition alphaTab avec des noms courts de pads :
`K` grosse caisse · `S` caisse claire · `SR` cercle · `H` / `HO` / `HP` charleston fermée / ouverte / pied ·
`T1` `T2` `T3` toms · `C` crash · `R` ride · `RB` cloche. Les accords se notent entre parenthèses, suivis de la durée :

```
(K C).8 H.8 (S H).8 H.8 (K H).8 (K H).8 (S H).8 HO.8 |
```

## Crédits

- Forké de [backmeupplz/drumtutor](https://github.com/backmeupplz/drumtutor) (annoncé sous licence MIT dans son README).
- Rendu et lecture des partitions : [alphaTab](https://github.com/CoderLine/alphaTab) (MPL-2.0).
- Idées de métriques et de profil de kit : [bitmat-ch/drum.trainer](https://github.com/bitmat-ch/drum.trainer) (MIT).

## Interface MIDI Roland/Edirol UM-1 (macOS)

Le pilote Roland de l'UM-1 ne se charge plus depuis macOS 11 (signature obsolète).
`tools/um1-bridge` est un pont en espace utilisateur : il lit l'interface en USB et
la republie sur une entrée MIDI virtuelle « UM-1 (Laurent) », visible par Chrome.
`npm run dev` le compile (outils Xcode en ligne de commande requis) et le lance
automatiquement ; il attend si l'interface n'est pas branchée.
Capture de test : `tools/um1-bridge/um1-bridge --dump 10` (avec le pont arrêté).
Si le module MIDI Roland `RDUSB0009Midi.plugin` est copié dans `/Library/Audio/MIDI Drivers`
(sans l'extension noyau), macOS ouvre lui-même l'interface sous le nom « UM-1 » et le pont s'efface.
