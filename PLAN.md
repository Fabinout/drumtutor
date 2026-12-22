# Prof de batterie IA : plan détaillé

> Roland TD-4 + interface MIDI/USB, écran sur le pupitre, retour audio de l'ordinateur vers le MIX IN du TD-4, un coach IA (Claude ou Umans) et une bibliothèque Guitar Pro.

---

## 1. Ce qui existe sur GitHub et ce qu'on réutilise

| Projet | Licence | Ce qu'il apporte | Décision |
|---|---|---|---|
| **[CoderLine/alphaTab](https://github.com/CoderLine/alphaTab)** (≈2k ★, v1.9, actif) | MPL-2.0 | Lit les fichiers GP3/4/5/GPX/GP7-8. Affiche la partition de batterie (notation et tablature) avec un curseur qui suit la lecture. Le synthé intégré (alphaSynth + SoundFont) joue les autres pistes, et on peut couper une piste. Le format texte **alphaTex** gère les percussions (`\instrument percussion`, articulations `KickHit`, `HiHatOpen`…). Tourne dans le navigateur **et** sous Node. | **Brique centrale** (dépendance npm, pas de fork) |
| **[backmeupplz/drumtutor](https://github.com/backmeupplz/drumtutor)** | MIT | App web Preact + TS + Vite. Entrée Web MIDI, évaluation des coups (correct/en avance/en retard/raté), découpage en segments, curriculum qui monte le BPM progressivement (`src/learning/*`). Petit projet (8 commits), facile à reprendre. | **Fork comme squelette**. On garde `learning/` et `engine/midi-input`, on remplace le rendu par alphaTab |
| **[bitmat-ch/drum.trainer](https://github.com/bitmat-ch/drum.trainer)** | MIT | Svelte + backend Go. Profils de kit (on tape chaque pad pour le mapper), métriques par prise (taux de notes jouées, décalage moyen, dispersion ±ms, coups en trop), statistiques par instrument, piste d'accompagnement audio calée au tempo. | **Source d'idées et de code** (métriques, mapping). Trop « SaaS » pour un fork (OAuth, partage, modération) |
| [hermesx101/MIDrums](https://github.com/hermesx101/MIDrums) | Apache-2.0 | App native en Rust, mêmes fonctions, Windows seulement | Référence UX |
| [Perlence/PyGuitarPro](https://github.com/Perlence/PyGuitarPro) | LGPL-3.0 | Parseur GP3-5 en Python | Inutile si backend TS (alphaTab lit aussi les GP sous Node) |
| [facebookresearch/demucs](https://github.com/facebookresearch/demucs) | MIT | Sépare les instruments d'un enregistrement : produit la **version sans batterie** d'un vrai morceau | Phase 5 (optionnel) |

**Problème repéré dans drumtutor :** la fenêtre de tolérance est une fraction de temps (±15 % de la noire). À 60 BPM, ça laisse passer ±150 ms, ce qui est beaucoup trop large. Il n'y a pas non plus de compensation de latence. Ces deux points sont à refaire (voir §4).

---

## 2. Architecture

```
┌────────────────────────── Laptop (macOS) ───────────────────────────┐
│  Chrome / Electron (client)                     Serveur local Node  │
│  ┌──────────────────────────────┐   HTTP/WS   ┌───────────────────┐ │
│  │ UI partition (alphaTab)      │◄───────────►│ Bibliothèque GP   │ │
│  │ Moteur temps réel :          │             │  (index, métadonnées)
│  │  - Web MIDI in (TD-4)        │             │ SQLite : profil,  │ │
│  │  - Web Audio : clic,         │             │  sessions, prises │ │
│  │    accompagnement, synthé    │             │ Coach IA (LLM)    │ │
│  │  - Scoring (packages/core)   │             │  clés API ici     │ │
│  └──────┬───────────────▲───────┘             └───────────────────┘ │
│   sortie audio      USB MIDI                                         │
└─────────┼───────────────┼────────────────────────────────────────────┘
          ▼               │
   TD-4 MIX IN ──► casque (kit + clic + musique)      TD-4 MIDI OUT ──┘
```

### Décisions prises
- Client : **Chrome + serveur local**, usage personnel sur **Mac et Windows**. Android plus tard, pas dans la V1.
- IA : **les trois fournisseurs** (Anthropic API, Umans, CLI Claude) derrière une interface `LlmProvider`, avec un **suivi du coût** de chaque appel (§6.1).
- Code de départ : **fork de drumtutor** → https://github.com/Fabinout/drumtutor (remote `upstream` = projet d'origine). Monorepo npm workspaces.
- Matériel : TD-4, **kit d'origine** (grosse caisse, caisse claire, charleston + pédale, 3 toms, crash, ride), interface **Roland/Edirol UM-1EX**.
- Audio : **prise casque du Mac → MIX IN du TD-4**.
- Pilotage : **pavé tactile et clavier du PC** (le portable est à portée de main). Pas de commandes par les pads en V1.
- Bibliothèque : fichiers Guitar Pro, **probablement GP7** (à vérifier : l'indexeur détectera la version).
- Les données d'entraînement ne sont pas confidentielles : on peut envoyer à l'IA des statistiques détaillées.
- Front : on reste sur **Preact + TS** (déjà dans le fork, API compatible React, peu de dépendances).

### Profil musical (oriente tout le curriculum)
- **Binaire uniquement** (jamais de ternaire) : **punk et hard rock**.
- Priorité à la **stabilité du tempo et du groove**, plutôt qu'aux breaks compliqués.
- Conséquences :
  - Exercices dominants : grooves en croches et doubles croches à la charleston ou à la ride, variations de grosse caisse, **endurance à tempo élevé** (punk 160-200 BPM), ouvertures et fermetures de charleston, crash sur le 1, **breaks courts qui retombent sur le 1**.
  - Travail du **tempo intérieur** : clic qui disparaît des mesures (1 sur 2, puis 2 sur 4…), et l'app mesure la dérive pendant les « trous ».
  - Métriques mises en avant : **régularité** (écart-type), **dérive du tempo**, biais pousser/traîner, régularité de vélocité de la grosse caisse et de la caisse claire. La précision « parfaite » des breaks passe au second plan.
  - Lecture façon Agostini : uniquement les rythmes binaires (croches, doubles croches, syncopes, silences).
  - Les positions de triolet ne sont pas analysées par défaut.

### Retour pendant le jeu : choix pédagogique
La recherche sur l'apprentissage moteur montre qu'un retour **permanent et immédiat** accélère les progrès au début, mais crée une dépendance : on joue moins bien quand il disparaît (c'est l'« hypothèse de guidage »). Ce qui marche le mieux, c'est un **retour direct qu'on réduit progressivement** :
1. **Découverte** (nouvel exercice, tempo lent) : retour direct complet, avec les notes colorées et la jauge avance/retard en temps réel.
2. **Consolidation** : retour direct simplifié (une seule jauge globale de régularité), et le détail après la prise.
3. **Validation** : **prise « à l'aveugle »**, sans retour pendant le jeu, avec un bilan à la fin. C'est cette prise qui valide le passage au tempo supérieur.
Le coach décide de la phase selon la maîtrise. On peut forcer un mode dans les réglages.

### Contraintes multiplateformes
- **L'interface MIDI/USB se branche sur l'appareil qui fait tourner Chrome.** Sur Android, il faut un adaptateur USB-OTG. Chrome Android gère Web MIDI.
- **Web MIDI ne fonctionne que dans un contexte sécurisé** (`localhost` ou HTTPS). Une tablette qui ouvre `http://192.168.x.x:3000` n'aura **pas** accès au MIDI. Deux solutions :
  1. le serveur local sert le front en **HTTPS** avec un certificat local (`mkcert`, à installer une fois sur la tablette) ;
  2. **front autonome (PWA)** qui marche sans serveur : données dans IndexedDB, synchronisées avec le serveur quand il est joignable, et appel LLM direct (clé stockée sur l'appareil). Cette option est retenue comme filet de sécurité : **le scoring et la séance ne doivent jamais dépendre du serveur**, seuls l'indexation GP, le coach IA et l'historique long terme en ont besoin.
- La latence audio d'Android est plus élevée et plus variable : la calibration (§3.2) est indispensable, à refaire par appareil, et l'offset est stocké par appareil.
- Le serveur (Node) tourne sur le Mac ou le PC où se trouve la bibliothèque Guitar Pro. La CLI Claude (abonnement) n'est disponible que via ce serveur.

**Pourquoi un client léger (Chrome) au départ :** Web MIDI fonctionne nativement dans Chrome et Edge, et alphaTab est une bibliothèque web. Le TS est partagé entre le front et le back. Pour passer ensuite à un client lourd, on l'emballe dans **Electron** (qui embarque Chromium, donc Web MIDI). ⚠️ **Pas Tauri** : sur macOS, Tauri utilise WKWebView, qui ne gère pas Web MIDI. Safari et Firefox sont exclus pour la même raison.

**Monorepo (pnpm) :**
```
apps/web        front (fork de drumtutor : Preact ou React, alphaTab, Web MIDI/Audio)
apps/server     Fastify + SQLite (Drizzle) + indexeur GP + coach LLM
packages/core   TS pur, testé : horloge, matching, scoring, modèle d'exercice
packages/coach  prompts, schémas des outils (tool use), validation alphaTex
```

---

## 3. Audio, MIDI et horloge (le point le plus délicat)

### 3.1 Mapping du TD-4 (valeurs par défaut, **à confirmer** avec l'écran « Moniteur MIDI »)
| Pad | Note | Pad | Note |
|---|---|---|---|
| Grosse caisse | 36 | Tom 1 / 2 / 3 | 48 / 45 / 43 |
| Caisse claire (peau) | 38 | Crash (bord) | 49 |
| Caisse claire (cercle) | 40 | Ride / cloche | 51 / 53 |
| Charleston fermée / ouverte / pédale | 42 / 46 / 44 | Position de la pédale de charleston | CC#4 |

Un écran **Profil de kit** reprend l'idée de drum.trainer : on tape chaque pad pour enregistrer sa note. Les notes sont ensuite regroupées par classe d'équivalence (par exemple China ou Splash d'un fichier GP → Crash du TD-4, et un rimshot accepté comme caisse claire en mode tolérant).

### 3.2 Une seule horloge
- Les MIDI entrants donnent `event.timeStamp`, qui suit l'horloge `performance.now()`.
- Le clic et l'accompagnement sont programmés dans l'`AudioContext`, avec un planificateur à lookahead (pas `setTimeout`). La correspondance `audioCtx.currentTime` ↔ `performance.now()` passe par `getOutputTimestamp()`.
- **Latence de bout en bout :** `L_audio` (Mac → MIX IN → casque) + `L_midi` (pad → USB, quelques ms). Un batteur se cale sur **ce qu'il entend**, donc on compare :
  `t_attendu = t_programmé_audio + L_audio` et `t_mesuré = timestamp_midi − L_midi`.
- **Calibration** (assistant au premier lancement, puis à chaque changement de matériel) : on joue la caisse claire sur 32 clics, on prend la médiane du décalage et on enregistre l'offset. On refait un test de contrôle de 8 clics avant chaque session.

### 3.3 Mixage
Bus Web Audio séparés avec un volume chacun : **clic** (accent sur le 1, subdivisions optionnelles, clic qui se coupe une mesure sur N pour travailler le tempo intérieur), **accompagnement** (synthé alphaTab ou audio réel), **guide batterie** (la piste batterie du GP jouée doucement, coupée par défaut). L'app ne renvoie **jamais** de son pour les pads : c'est le TD-4 qui produit le son des fûts.

**Sons de l'accompagnement :** on ne peut pas réutiliser les sons de Guitar Pro. Ce sont des banques RSE propriétaires (Arobas), dans un format fermé, sous licence liée au logiciel. alphaTab joue des **SoundFonts SF2/SF3**, donc le plan est le suivant :
1. V1 : la SoundFont fournie avec alphaTab (`sonivox.sf2`, légère, son « MIDI ») ;
2. ensuite : une SoundFont GM gratuite de meilleure qualité (par exemple *GeneralUser GS* ou *FluidR3_GM*, 30-150 Mo), à choisir à l'oreille. Les guitares saturées restent le point faible des SoundFonts ;
3. phase 5 : le **vrai morceau** (MP3) sans batterie (Demucs), calé sur la partition. C'est la solution qui sonne vraiment bien pour du punk ou du hard rock.

---

## 4. Scoring (déterministe, temps réel, sans IA)

**Matching :** pour chaque classe d'instrument, on associe de façon optimale les notes attendues et les coups joués (programmation dynamique sur des séquences triées). Les fenêtres sont **en millisecondes**, plafonnées à 40 % de l'écart avec la note voisine :
- parfait ≤ 15 ms · bon ≤ 35 ms · limite ≤ 70 ms · au-delà : raté, et le coup compte comme coup en trop
- bon fût mais mauvaise articulation (charleston ouverte au lieu de fermée) : coup juste, articulation fausse

**Métriques par prise, par segment et dans l'historique :**
- Taux de notes jouées, coups en trop, mauvais pad
- **Biais** (décalage moyen, qui montre si l'on pousse ou si l'on traîne) et **régularité** (écart-type)
- Biais **par position dans le temps** (1, e, &, a ; croches de triolet), qui révèle par exemple « en retard sur les doubles croches impaires »
- Biais **par membre** (main droite, main gauche, pied droit, pied gauche), déduit de l'instrument et du doigté indiqué dans l'exercice
- **Dérive du tempo** : régression linéaire des décalages dans le temps (accélère ou ralentit)
- **Dynamique** : contraste entre accents et notes fantômes, régularité de la vélocité
- Charleston : précision de la pédale (CC4) sur les ouvertures et fermetures
- Score global de 0 à 100 sur une formule pondérée, configurable

**Affichage :** pendant le jeu, chaque note de la partition alphaTab se colore (vert, jaune, rouge) et une petite jauge « en avance / en retard » s'affiche. Après la prise : une timeline note par note (style drum.trainer) et une heatmap par mesure.

---

## 5. Modèle d'exercice

Tout exercice se ramène à une **partition alphaTab** et une configuration :
```jsonc
{
  "id": "rud-paradiddle-16th",
  "source": { "kind": "alphatex", "tex": "..." }      // ou { "kind": "gp", "file": "...", "track": 3, "bars": [17, 24] }
  "tags": ["rudiment", "main-gauche", "doubles-croches"],
  "tempo": { "start": 70, "target": 110, "stepUp": 4, "stepDown": 6 },
  "pass": { "minScore": 85, "consecutive": 2 },
  "click": { "subdiv": 2, "gapBars": 0 },
  "countIn": 1, "loops": 4,
  "sticking": "RLRR LRLL"
}
```
**Sources :**
1. **Gabarits** paramétrables : les 40 rudiments PAS, des grooves (rock, funk, shuffle, 6/8…), des breaks.
2. **Lecture syncopée « façon Agostini »** : un générateur de lignes rythmiques par niveau, à jouer sur caisse claire seule ou sur un ostinato (charleston croches + grosse caisse). ⚠️ Les livres Agostini sont protégés : l'app ne les reproduit pas. Tu peux par contre **transcrire tes propres exercices** en alphaTex pour ton usage personnel.
3. **Exercices générés par l'IA** en alphaTex, puis **validés** côté serveur : parsing alphaTab, vérification de la durée de chaque mesure et des instruments disponibles sur le TD-4. En cas d'échec, on relance l'IA avec l'erreur.
4. **Segments de morceaux GP**, découpés selon les marqueurs de section du fichier (Intro, Couplet, Refrain) ou par blocs de N mesures.

---

## 6. Coach IA

**Principe :** le LLM **n'est jamais dans la boucle temps réel**. Il décide **entre les exercices** et en début et fin de session.

| Niveau | Qui décide | Quoi |
|---|---|---|
| Micro (entre deux boucles) | Règles locales | tempo ± pas, répétition, passage à l'exercice suivant quand le critère est atteint |
| Méso (entre deux exercices) | **LLM** | changer d'exercice, cibler une faiblesse, générer une variante, feedback en français |
| Macro (début de journée) | **LLM** | plan de séance (durée, blocs), révisions espacées des points faibles, objectifs de la semaine |

**Appel au LLM :** profil, objectifs, résumé de l'historique (agrégé, compact) et stats détaillées des dernières prises. On impose des **outils typés** (tool use) au lieu de texte libre : `plan_session`, `select_exercise`, `generate_exercise(alphaTex)`, `adjust_tempo`, `give_feedback`. Le retour est en JSON validé (zod).

**Plan type d'une séance de 45 min (modifiable par l'IA) :** 5 min de calibration et d'échauffement (rudiments lents) · 10 min de technique ciblée · 10 min de lecture (Agostini-like) · 15 min de morceau segment par segment · 5 min de bilan avec feedback et objectif du lendemain.

**Fournisseurs, derrière une interface `LlmProvider` :**
- **API Anthropic** (clé `sk-ant-…`, facturée à l'usage). Modèle par défaut `claude-sonnet-5-5`, `claude-haiku-5-5` pour les feedbacks courts.
- **Umans** : expose une API compatible Anthropic (`https://api.code.umans.ai/v1/messages`) et OpenAI. Le **même SDK** suffit en changeant `baseURL` et la clé. Modèles `umans-*`.
- **Abonnement Claude Pro/Max** : il ne fournit **pas** de clé API. Pour l'utiliser, on passe par la CLI Claude Code en mode headless (`claude -p --output-format json`) ou par l'Agent SDK connecté à ton compte. Ça convient à un usage personnel, mais c'est plus lent (≈ secondes) et ça a des quotas.
- Mode **hors ligne** : sans LLM, seules les règles locales et le curriculum fixe pilotent la séance.

---

### 6.1 Chiffrage du coach IA

Tarifs de l'API Anthropic au 22/12/2026, en $ par million de tokens (entrée / sortie) : **Opus 5.5** 4 / 20 · **Sonnet 5.5** 2 / 10 · **Haiku 5.5** 0,10 / 0,50.

Hypothèses pour une séance de 45 min :
- 1 appel « plan du jour » (≈ 6k tokens en entrée, 2k en sortie) ;
- 10 appels « exercice suivant » (≈ 4k en entrée, 1k en sortie chacun) ;
- 1 appel « bilan » (≈ 5k en entrée, 1,5k en sortie).

Soit ≈ **51k tokens en entrée et 13,5k en sortie** par séance. On ajoute +30 % en sortie pour la réflexion du modèle, d'où ≈ 17,5k.

| Modèle | Par séance | Par mois (1 séance/jour) |
|---|---|---|
| Claude Opus 5.5 (modèle par défaut) | ≈ 0,55 $ | ≈ 16 $ |
| Claude Sonnet 5.5 | ≈ 0,28 $ | ≈ 8 $ |
| Claude Haiku 5.5 | ≈ 0,01 $ | ≈ 0,45 $ |
| Umans (forfait) | 0 $ en plus | prix de l'abonnement |
| Abonnement Claude Pro/Max via `claude -p` | 0 $ en plus | dans les quotas de l'abonnement |

- Le **cache de prompt** (système et profil stables) réduit l'entrée d'environ 30 à 50 %.
- On peut **mélanger les modèles** : un gros modèle pour le plan du jour et le bilan, Haiku pour les décisions « exercice suivant ». On tombe alors à ≈ 4 à 5 $/mois.
- L'app **enregistre l'usage réel** de chaque appel (tokens d'entrée, de sortie et lus en cache, modèle, fournisseur) dans `coach_log`. Un écran « Coût » affiche la dépense du jour, du mois et par séance, et alerte au-delà d'un plafond réglable.

## 7. Mode morceau (bibliothèque Guitar Pro)

1. **Indexeur** (serveur, alphaTab sous Node) : scanne le dossier, extrait titre, artiste, tempo, présence d'une piste batterie, marqueurs de section et une **estimation de difficulté** (densité de notes, doubles croches, indépendance des membres). Résultat dans SQLite, avec une recherche.
2. **Lecture** : piste batterie affichée, autres pistes jouées par le synthé (SoundFont GM de qualité), piste batterie coupée ou en guide.
3. **Travail par segment** : boucle sur une section, tempo réduit puis montée progressive, critère de réussite, puis enchaînement des segments 1+2, 2+3… (logique déjà présente dans le `segmenter` et le `curriculum` de drumtutor).
4. **Heatmap du morceau** : maîtrise par mesure dans le temps. Le coach propose « aujourd'hui : refrain 2 à 85 % du tempo ».
5. *(Phase 5)* **Vrai son** : un MP3 du morceau passé dans Demucs donne une version sans batterie, calée sur la partition grâce aux sync points d'alphaTab. Le fichier GP peut aussi contenir une piste audio (GP8).

---

## 8. Ergonomie « au pupitre »
- Mode plein écran **grande police**, lisible à 1 m. Thème sombre.
- **Contrôle mains libres** : des combinaisons de pads servent de commandes (par exemple 2 coups de crash à l'arrêt = start/stop, tom 3 ×2 = recommencer le segment). Il reste aussi le clavier et une pédale USB.
- Synthèse vocale (Web Speech, en français) pour les consignes courtes du coach entre les exercices : « On remonte à 96, attention, tu pousses sur les &. »
- Défilement : page qui tourne ou partition qui défile en continu (alphaTab gère les deux).

---

## 9. Données (SQLite)
`kit_profile`, `calibration`, `exercise` (gabarits + générés), `song` (index GP), `session`, `attempt` (statistiques agrégées), `attempt_hits` (coups bruts, pour rejouer et analyser), `skill` (estimations par compétence : lecture, indépendance, vitesse par rudiment…), `coach_log` (prompts et réponses, pour déboguer le coach).

---

## 10. Feuille de route

| Phase | Contenu | Livrable testable |
|---|---|---|
| **0. Socle** ✅ | Fork de drumtutor, monorepo, alphaTab intégré, écran Moniteur MIDI, `packages/core` (kit TD-4, parseur MIDI, alphaTex) + tests | Je tape un pad et je vois la note |
| **1. Horloge et métronome** ✅ | Planificateur Web Audio, routage vers le MIX IN, assistant de calibration | Clic propre dans le casque, offset mesuré |
| **2. Scoring** ✅ | `packages/core` (matching, métriques) + tests par rejeu de fichiers MIDI enregistrés, coloration des notes | Paradiddle noté au ms près |
| **3. Exercices et progression locale** ✅ | Modèle d'exercice, gabarits (rudiments, grooves, lecture), contrôleur de tempo, SQLite, historique | Séance complète sans IA |
| **4. Coach IA** ✅ | `LlmProvider` (Anthropic, Umans, CLI Claude), outils, génération et validation d'alphaTex, plan du jour, feedback vocal | L'IA adapte la séance |
| **5. Morceaux GP** | Indexeur, segments, heatmap, (Demucs, audio réel) | Je travaille un morceau de ma bibliothèque |
| **6. Confort** | Contrôle par les pads, plein écran pupitre, Electron, tableaux de bord de progression | Usage quotidien |

**Tests :** enregistrer de vraies sessions MIDI en JSON et les **rejouer** dans `packages/core` pour des tests de non-régression du scoring. Générer des jeux synthétiques (décalage ou jitter connus) pour vérifier les métriques.
