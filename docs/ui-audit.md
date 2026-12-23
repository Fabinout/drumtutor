# Audit UI de Laurent (règles deslop-ui, .claude/skills/deslop-ui/SKILL.md)

## Global
G1. Police monospace partout (app.css body). Règle : monospace seulement pour du texte machine. → police sans-serif système (`ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`), chiffres en `font-variant-numeric: tabular-nums` (classe Tailwind `tabular-nums`) là où ils s'alignent (BPM, ms, scores, tableaux).
G2. Menu de 9 entrées dont du technique / du mort : « Ancien (MIDI) » (app drumtutor d'origine, code zombie), « Partition » (page de démo), « Moniteur MIDI » (jargon). → menu : Bibliothèque, Exercice, Coach, Historique, Réglages. « Réglages » regroupe Calibration, Métronome et « Test de la batterie » (ex-moniteur) en onglets gardés dans l'URL.
G3. Un sous-titre explicatif sous chaque titre de page (« Tous les exercices classés… », « Ton professeur de batterie… », « Tes dernières prises… », « Les réglages se modifient à l'arrêt… »). → supprimer.
G4. Mots joints par « · » partout (lignes de la bibliothèque, ligne de stats de l'exercice, titre du graphique, moniteur, légende). → mise en page (colonnes, lignes séparées) ou suppression.
G5. Messages d'erreur qui fuient la technique : « Accès MIDI refusé : NotAllowedError: Permission to use Web MIDI API was not granted. », « CC4 », « mapping », numéros de notes MIDI. → texte clair en français.
G6. Orange = couleur d'accent des boutons ET des avertissements ET du statut « limite ». Couleur seulement pour le sens : l'avertissement calibration (cas normal) ne doit pas être orange.
G7. Un bouton plein (primaire) par vue maximum. Aujourd'hui : bibliothèque ~50, coach 4, exercice 2-3.

## Bibliothèque
B1. Chaque carte a un bouton plein « Travailler » → la carte entière est cliquable (lien vers l'exercice), avec un repère visible (chevron ›) avant survol.
B2. Badge « Découverte » sur toutes les cartes (cas par défaut) → badge seulement pour une exception (ex. « Maîtrisé »). La phase n'apparaît que si l'exercice est commencé.
B3. Données à faible valeur : « départ 70 » (doublon de « 70 → 140 BPM »), « aucune prise », barre de progression vide, compteur « (16) », pastilles de difficulté ●○○○○ ET « Niveau 1 » (deux représentations du même fait). → garder un seul « Niveau N », le tempo actuel → cible seulement si commencé, sinon le tempo de départ.
B4. Bloc « À travailler aujourd'hui » encadré + « jamais commencé · 70 → 140 BPM » + 3 boutons pleins. → liste simple, lignes cliquables ; le seul bouton plein de la page = « Commencer » sur la 1re suggestion.
B5. Description longue tronquée sur chaque carte → description en `title` (infobulle), carte = titre + niveau + tempo.
B6. Filtres (niveau, masquer maîtrisés) pas dans l'URL → les mettre dans le hash (`#/bibliotheque?niveau=2&maitrises=0`).

## Exercice
E1. Le titre apparaît 3 fois (liste déroulante, titre, titre de la partition alphaTab). → masquer le titre dans alphaTab (`NotationElement.ScoreTitle` etc. à false), garder un titre de page ; la liste déroulante devient un lien « Changer d'exercice » vers la bibliothèque ou reste mais sans répéter le titre en dessous.
E2. 7 lignes de texte avant la partition (niveau, description, badge+phrase, ligne stats « · », lien historique, ligne calibration orange, message MIDI orange de 2 lignes). La partition doit être l'élément dominant. → une ligne de statut : phase (texte simple) + objectif ; tempo actuel/cible dans le contrôle tempo ; description en infobulle ; calibration et MIDI : un seul avertissement court seulement si action nécessaire.
E3. « Mode de retour Direct / À l'aveugle » manuel alors que l'app gère les phases elle-même, avec l'avertissement « Ce mode ne compte pas pour la progression ». → retirer le choix manuel (la phase décide), ou le déplacer dans un menu secondaire. Choix : retirer.
E4. Résultats : « 94 / 100 », « Notes réussies 48/48 », « Détail 40 parfaites · 8 bonnes · 0 limites · 0 ratées », « 3 coups en trop », « Prises de la séance : 1 », biais/régularité/dérive, « −0.0 ms/mesure ». → score + une phrase de diagnostic ; détail (répartition, dérive, par position) repliable ; pas de « −0.0 » ; masquer les compteurs à 0.
E5. Plusieurs boutons pleins (Démarrer, Prise suivante, Conseil du coach) → un seul plein selon l'état (avant prise : Démarrer ; après : Prise suivante), les autres en secondaire.
E6. Panneau partition blanc pleine largeur avec grand vide dessous ; ok mais réserver la place des résultats sans décalage de mise en page.

## Coach
C1. 4 cartes encadrées, chacune avec un bouton plein (Préparer ma séance, Créer, Faire le bilan, Enregistrer). → bouton plein unique « Préparer ma séance » ; les autres en secondaire ; cadres supprimés (sections séparées par l'espacement).
C2. Réglages du fournisseur / plafond / coût sur la page principale → les déplacer dans Réglages (onglet « Coach ») ou dans une section repliée en bas.
C3. Libellé « Plafond mensuel ($) » + sous-texte → un libellé.

## Historique
H1. Graphique : marqueurs ronds → marqueurs carrés, points isolés visibles. Axe X par date → par numéro de prise (les prises d'une séance se tassent).
H2. Double axe score + tempo sur le même graphique, légende « À l'aveugle (plein) · Direct (creux) ». → deux petits graphiques empilés (score, tempo) partageant l'axe X, ou score seul avec tempo en infobulle. Choix : deux graphiques empilés.
H3. Titre « Évolution · <exercice> » répète la liste déroulante ; « 7 prises » compteur inutile.
H4. Bouton « Supprimer » encadré sur chaque ligne → icône/lien discret au survol de la ligne avec confirmation ; ligne cliquable (ouvre l'exercice).
H5. Liste longue → afficher les 20 dernières + « Afficher plus ».

## Métronome
M1. Chaque réglage dans sa propre carte encadrée (7 cadres). → une seule zone, réglages en grille sans cadres.
M2. Sous-titre et sous-label « 0 mesure muette = toujours audible. » → infobulle.
M3. « Volume (80 %) » + champ « 80 » : même valeur affichée deux fois. Pareil pour Tempo. → un seul affichage.

## Calibration
K1. Sous-texte technique (« Une mesure de décompte (4/4) puis 8 mesures de noires (32 clics) ») → une phrase d'action.
K2. « Calibration enregistrée » / « Aucune calibration enregistrée. » : fait répété ; cadres imbriqués. → une ligne « Décalage actuel : 23 ms » ou rien.

## Test de la batterie (ex-Moniteur MIDI)
T1. Numéros de notes « hit 36 · rim 40 » sur chaque carte → infobulle.
T2. « 0 coups » sur chaque pad → n'afficher le compteur qu'à partir d'un coup.
T3. Journal vide avec en-têtes de tableau → masquer tant que vide ; colonnes « Δ (ms) », « Canal » techniques → infobulle ou suppression du canal.
