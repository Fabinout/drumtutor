/**
 * Serveur local de Laurent.
 * Rôles prévus : index de la bibliothèque Guitar Pro, historique (SQLite),
 * coach IA (les clés API restent ici, jamais dans le navigateur).
 * Le scoring et la séance tournent dans le navigateur et ne dépendent pas de ce serveur.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const envPath = resolve(repoRoot, ".env");
if (existsSync(envPath)) {
  try {
    // Charge les clés API (ANTHROPIC_API_KEY, UMANS_API_KEY…) depuis le .env racine.
    process.loadEnvFile(envPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`Impossible de charger ${envPath} : ${message}`);
  }
}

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
