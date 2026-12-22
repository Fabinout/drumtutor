/**
 * Serveur local de Laurent.
 * Rôles prévus : index de la bibliothèque Guitar Pro, historique (SQLite),
 * coach IA (les clés API restent ici, jamais dans le navigateur).
 * Le scoring et la séance tournent dans le navigateur et ne dépendent pas de ce serveur.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";

const PORT = Number(process.env.LAURENT_PORT ?? 8787);
// Écoute uniquement en local : l'app est personnelle.
const HOST = process.env.LAURENT_HOST ?? "127.0.0.1";

const defaultDbPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../data/laurent.sqlite",
);

const app = buildApp({
  dbPath: process.env.LAURENT_DB ?? defaultDbPath,
  logger: true,
});

app.listen({ port: PORT, host: HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
