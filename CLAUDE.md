# Laurent : conventions du projet

Prof de batterie personnel : Roland TD-4 en MIDI (UM-1EX), app web Chrome + serveur local. Plan complet : PLAN.md.

## Structure (npm workspaces)
- `packages/core` : TypeScript **pur** (aucune API DOM / Web Audio / Web MIDI), testé avec vitest. Toute logique calculable (horloge, planification, scoring, calibration) va ici.
- `apps/web` : Preact + Vite + Tailwind 4. Importe `@laurent/core`. Web MIDI, Web Audio, alphaTab.
- `apps/server` : Fastify (local, 127.0.0.1).

## Règles
- TS strict, pas de `any`. Imports relatifs avec extension `.ts` dans packages/core (ex. `./kit.ts`), et réexport dans `packages/core/src/index.ts`.
- Commentaires, textes d'interface et noms de tests en **français**. Identifiants de code en anglais.
- Unités : temps audio en **secondes** (AudioContext), temps MIDI / performance.now en **millisecondes**. Le suffixe du nom le dit : `timeSec`, `timeMs`.
- Couleurs : variables CSS de `apps/web/src/app.css` (`var(--color-accent)` etc.).
- `localStorage` : toujours dans un try/catch, préfixe de clé `laurent:`.
- Pas de nouvelle dépendance npm sans nécessité.

## Vérifier avant de rendre la main
```
npm test            # tests de packages/core
npm run build       # typecheck + build du front + typecheck serveur
```
Ne pas faire de commit git : la relecture et le commit sont faits ensuite.
