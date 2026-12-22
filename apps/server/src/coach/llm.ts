/**
 * Interface commune aux fournisseurs LLM du coach : API Anthropic, API
 * compatible Umans, CLI Claude Code et CLI Umans, plus un faux fournisseur
 * pour les tests.
 */
import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { CoachConfig } from "../db.ts";

export interface LlmRequest {
  system: string;
  user: string;
  maxTokens: number;
  effort?: "low" | "medium" | "high";
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface LlmResponse {
  text: string;
  model: string;
  usage: LlmUsage;
}

export interface LlmProvider {
  readonly name: "anthropic" | "umans" | "claude-cli" | "umans-cli" | "fake";
  readonly model: string;
  complete(req: LlmRequest): Promise<LlmResponse>;
}

export interface AnthropicProviderOptions {
  apiKey: string;
  model: string;
  baseURL?: string;
  name?: "anthropic" | "umans";
}

/** Message brut minimal commun aux réponses Message et BetaMessage du SDK. */
interface RawMessage {
  stop_reason: string | null;
  content: Array<{ type: string; text?: string }>;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
  };
  model: string;
}

function toLlmResponse(msg: RawMessage, fallbackModel: string): LlmResponse {
  if (String(msg.stop_reason) === "refusal") {
    throw new Error("Le modèle a refusé la demande");
  }
  let text = "";
  for (const block of msg.content) {
    if (block.type === "text" && typeof block.text === "string") {
      text += block.text;
    }
  }
  return {
    text,
    model: msg.model || fallbackModel,
    usage: {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
      cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    },
  };
}

function translateAnthropicError(error: unknown): Error {
  if (error instanceof Anthropic.AuthenticationError) {
    return new Error("clé API invalide");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new Error("quota atteint, réessaie plus tard");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new Error("fournisseur injoignable");
  }
  if (error instanceof Anthropic.APIError) {
    return new Error(
      `erreur du fournisseur (${error.status ?? "inconnue"})`,
    );
  }
  if (error instanceof Error) return error;
  return new Error(String(error));
}

/** Fournisseur branché sur le SDK Anthropic (API Anthropic ou API compatible Umans). */
export class AnthropicProvider implements LlmProvider {
  readonly name: "anthropic" | "umans";
  readonly model: string;
  private readonly client: Anthropic;

  constructor(opts: AnthropicProviderOptions) {
    this.name = opts.name ?? "anthropic";
    this.model = opts.model;
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      ...(opts.baseURL === undefined ? {} : { baseURL: opts.baseURL }),
    });
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    let message: RawMessage;
    try {
      if (this.name === "anthropic") {
        const params = {
          model: this.model,
          max_tokens: req.maxTokens,
          system: [
            {
              type: "text" as const,
              text: req.system,
              cache_control: { type: "ephemeral" as const },
            },
          ],
          messages: [{ role: "user" as const, content: req.user }],
          output_config: { effort: req.effort ?? "medium" },
          betas: ["server-side-fallback-2026-07-01" as const],
          fallbacks: "default" as const,
        };
        // `fallbacks` n'est peut-être pas encore reconnu par tous les types du SDK :
        // on force le type attendu par create() si nécessaire.
        const msg = await this.client.beta.messages.create(
          params as unknown as Parameters<
            typeof this.client.beta.messages.create
          >[0],
        );
        message = msg as unknown as RawMessage;
      } else {
        // API compatible Anthropic : options bêta (output_config, betas, fallbacks) ignorées.
        const msg = await this.client.messages.create({
          model: this.model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: [{ role: "user", content: req.user }],
        });
        message = msg as unknown as RawMessage;
      }
    } catch (error) {
      throw translateAnthropicError(error);
    }
    return toLlmResponse(message, this.model);
  }
}

export interface CliProviderOptions {
  name: "claude-cli" | "umans-cli";
  model?: string;
}

interface CliResult {
  result?: unknown;
  is_error?: unknown;
  model?: unknown;
  usage?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCliJson(stdout: string): CliResult | null {
  let last: CliResult | null = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) continue;
      last = parsed as CliResult;
      if ("result" in parsed || "is_error" in parsed) return last;
    } catch {
      // ligne JSON incomplète ou statut : ignorée
    }
  }
  return last;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Fournisseur qui passe par une CLI locale (`claude` ou `umans claude`). */
export class CliProvider implements LlmProvider {
  readonly name: "claude-cli" | "umans-cli";
  readonly model: string;

  constructor(opts: CliProviderOptions) {
    this.name = opts.name;
    this.model = opts.model ?? "default";
  }

  complete(req: LlmRequest): Promise<LlmResponse> {
    const prompt = `${req.system}\n\n${req.user}`;
    const bin = this.name === "claude-cli" ? "claude" : "umans";
    // Claude Code est un agent : on lui retire tous ses outils et on le lance hors du dépôt
    // (dossier temporaire) pour qu'il ne lise aucun fichier ni CLAUDE.md du projet.
    const agentArgs = ["-p", prompt, "--output-format", "json", "--tools", ""];
    const args =
      this.name === "claude-cli"
        ? agentArgs
        : ["claude", "--model", this.model, ...agentArgs];

    return new Promise<LlmResponse>((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], cwd: tmpdir() });
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const finish = (error: Error | null, response?: LlmResponse): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        if (error) reject(error);
        else resolve(response as LlmResponse);
      };

      timer = setTimeout(() => {
        child.kill("SIGTERM");
        const killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
        killTimer.unref();
        finish(
          new Error(`Délai dépassé (180 s) pour le fournisseur ${this.name}`),
        );
      }, 180_000);

      child.stdout.on("data", (chunk: Buffer | string) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });
      child.on("error", (error: Error) => {
        finish(
          new Error(`Impossible de lancer ${bin} : ${error.message}`),
        );
      });
      child.on("close", (code: number | null) => {
        if (settled) return;
        if (code !== 0) {
          const detail = stderr.trim().slice(0, 300);
          finish(
            new Error(
              `Le fournisseur ${this.name} a échoué (code ${code ?? "inconnu"})${detail ? ` : ${detail}` : ""}`,
            ),
          );
          return;
        }
        const parsed = parseCliJson(stdout);
        if (!parsed) {
          finish(
            new Error(`Réponse illisible du fournisseur ${this.name}`),
          );
          return;
        }
        if (parsed.is_error === true) {
          const detail =
            typeof parsed.result === "string"
              ? parsed.result
              : "erreur inconnue";
          finish(
            new Error(`Erreur du fournisseur ${this.name} : ${detail}`),
          );
          return;
        }
        const usage = isRecord(parsed.usage) ? parsed.usage : {};
        finish(null, {
          text: typeof parsed.result === "string" ? parsed.result : "",
          model: typeof parsed.model === "string" ? parsed.model : this.model,
          usage: {
            inputTokens: numberOrZero(usage.input_tokens),
            outputTokens: numberOrZero(usage.output_tokens),
            cacheReadTokens: numberOrZero(usage.cache_read_input_tokens),
          },
        });
      });
    });
  }
}

/** Fournisseur factice pour les tests : la réponse vient d'une fonction. */
export class FakeProvider implements LlmProvider {
  readonly name = "fake" as const;
  readonly model = "fake";
  private readonly responder: (req: LlmRequest) => string;

  constructor(responder: (req: LlmRequest) => string) {
    this.responder = responder;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    return {
      text: this.responder(req),
      model: this.model,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    };
  }
}

/** Construit le fournisseur décrit par la configuration du coach. */
export function createProvider(
  cfg: CoachConfig,
  env: NodeJS.ProcessEnv,
): LlmProvider {
  switch (cfg.provider) {
    case "anthropic": {
      const apiKey = env.ANTHROPIC_API_KEY;
      if (!apiKey) {
        throw new Error(
          "clé API Anthropic manquante : définis ANTHROPIC_API_KEY dans le fichier .env à la racine du dépôt",
        );
      }
      return new AnthropicProvider({ apiKey, model: cfg.model });
    }
    case "umans": {
      const apiKey = env.UMANS_API_KEY;
      if (!apiKey) {
        throw new Error(
          "clé API Umans manquante : définis UMANS_API_KEY dans le fichier .env à la racine du dépôt",
        );
      }
      return new AnthropicProvider({
        apiKey,
        model: cfg.model,
        baseURL: "https://api.code.umans.ai",
        name: "umans",
      });
    }
    case "claude-cli":
      return new CliProvider({ name: "claude-cli", model: cfg.model });
    case "umans-cli":
      return new CliProvider({ name: "umans-cli", model: cfg.model });
  }
}
