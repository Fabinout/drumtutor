/**
 * Serveur local de Laurent.
 * Rôles prévus : index de la bibliothèque Guitar Pro, historique (SQLite),
 * coach IA (les clés API restent ici, jamais dans le navigateur).
 * Le scoring et la séance tournent dans le navigateur et ne dépendent pas de ce serveur.
 */
import Fastify from "fastify";
import { TD4_PADS } from "@laurent/core";

const PORT = Number(process.env.LAURENT_PORT ?? 8787);
// Écoute uniquement en local : l'app est personnelle.
const HOST = process.env.LAURENT_HOST ?? "127.0.0.1";

const app = Fastify({ logger: { level: "info" } });

app.get("/api/health", async () => ({ ok: true, version: "0.0.0" }));

app.get("/api/kit", async () => ({ pads: TD4_PADS }));

app.listen({ port: PORT, host: HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
