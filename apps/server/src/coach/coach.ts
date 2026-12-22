/**
 * Coach IA : construit le contexte (profil, catalogue, historique), appelle le
 * LLM avec un schéma JSON explicite, valide la réponse et relance une fois en
 * cas de réponse invalide. Chaque appel est journalisé avec son coût estimé.
 */
import {
  estimateCostUsd,
  extractJson,
  parseDebrief,
  parseGenerated,
  parseNextStep,
  parsePlan,
  replayHistory,
} from "@laurent/core";
import type {
  Debrief,
  Exercise,
  ExerciseProgress,
  GeneratedExercise,
  NextStep,
  ParseResult,
  SessionPlan,
  TakeRecord,
} from "@laurent/core";
import type { CoachLogRepository, TakeRepository } from "../db.ts";
import type { LlmProvider, LlmRequest, LlmResponse } from "./llm.ts";

export interface CoachDeps {
  provider: () => LlmProvider;
  repo: TakeRepository;
  catalog: Exercise[];
  log: CoachLogRepository;
}

type CoachKind = "plan" | "next" | "generate" | "debrief";

const ROLE_PROMPT =
  "Tu es Laurent, professeur de batterie. Tu tutoies ton élève et tu lui parles en français, d'un ton bienveillant et direct. " +
  "Tes réponses sont courtes, concrètes et hiérarchisées. " +
  "Tu ne réponds jamais par du texte libre : uniquement un objet JSON valide correspondant au schéma demandé.";

const PLAN_SCHEMA = `{
  "message": "string — message court d'accueil en français, tutoiement",
  "focus": "string — objectif principal de la séance",
  "blocks": [
    { "exerciseId": "id existant du catalogue", "minutes": 10, "goal": "objectif court en français" }
  ]
}`;

const NEXT_STEP_SCHEMA = `{
  "action": "continue" | "switch" | "generate",
  "exerciseId": "id du catalogue (obligatoire si action = switch, optionnel sinon)",
  "bpm": 100,
  "mode": "direct" | "blind",
  "message": "conseil court en français, tutoiement",
  "generated": {
    "title": "string",
    "focus": "string",
    "category": "groove | fill | rudiment | reading | endurance",
    "level": 1,
    "body": "corps alphaTex binaire",
    "tempoStart": 80,
    "tempoTarget": 140,
    "sticking": "optionnel : jetons D, G, >D ou >G séparés par des espaces"
  }
}
("generated" n'est utile que si action = generate ; "bpm" et "mode" sont optionnels.)`;

const GENERATED_SCHEMA = `{
  "title": "string — titre court en français",
  "focus": "string — consigne pédagogique courte en français",
  "category": "groove | fill | rudiment | reading | endurance",
  "level": 1,
  "body": "corps alphaTex binaire, mesures 4/4 terminées par |",
  "tempoStart": 80,
  "tempoTarget": 140,
  "sticking": "optionnel : jetons D, G, >D ou >G séparés par des espaces"
}`;

const DEBRIEF_SCHEMA = `{
  "message": "string — bilan court en français, tutoiement",
  "strengths": ["point fort", "autre point fort"],
  "weaknesses": ["point à améliorer"],
  "tomorrow": "string — objectif concret pour demain"
}`;

function excerpt(text: string): string {
  return text.slice(0, 2000);
}

function formatMs(value: number | null): string {
  if (value === null) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded} ms`;
}

/** Biais avec son sens en toutes lettres : le modèle confond facilement le signe. */
function formatBias(value: number | null): string {
  if (value === null) return "—";
  const ms = Math.abs(Math.round(value));
  if (ms <= 5) return `centré (${formatMs(value)})`;
  return value > 0 ? `en retard de ${ms} ms (traîne)` : `en avance de ${ms} ms (pousse)`;
}

function formatDrift(value: number | null): string {
  if (value === null) return "—";
  if (Math.abs(value) <= 2) return `stable (${formatMs(value)}/mesure)`;
  return value > 0 ? `ralentit (${formatMs(value)}/mesure)` : `accélère (${formatMs(value)}/mesure)`;
}

function formatTakeLine(take: TakeRecord): string {
  return `${take.dateIso} | ${take.exerciseId} | ${take.bpm} BPM | ${take.mode} | score ${take.score} | biais ${formatBias(take.meanOffsetMs)} | régularité ${formatMs(take.stdMs)} | dérive ${formatDrift(take.driftMsPerBar)}`;
}

interface AskOptions<T> {
  kind: CoachKind;
  demand: string;
  schema: string;
  effort: "low" | "medium" | "high";
  maxTokens: number;
  validate: (value: unknown) => ParseResult<T>;
}

export class Coach {
  private readonly deps: CoachDeps;

  constructor(deps: CoachDeps) {
    this.deps = deps;
  }

  /**
   * Contexte compact en français : profil du batteur, règles alphaTex,
   * catalogue, progression des exercices commencés et 15 dernières prises.
   */
  buildContext(): string {
    const lines: string[] = [];

    lines.push("## Profil musical");
    lines.push("- Binaire uniquement (jamais de ternaire) : punk et hard rock.");
    lines.push("- Priorité à la stabilité du tempo et du groove, plutôt qu'aux breaks compliqués.");
    lines.push("- Grooves en croches et doubles croches à la charleston ou à la ride, variations de grosse caisse, endurance à tempo élevé (punk 160-200 BPM), ouvertures et fermetures de charleston, crash sur le 1, breaks courts qui retombent sur le 1.");
    lines.push("- Travail du tempo intérieur : clic qui disparaît des mesures ; l'app mesure la dérive pendant les trous.");
    lines.push("- Métriques mises en avant : régularité (écart-type), dérive du tempo, biais pousser/traîner, régularité de la vélocité de la grosse caisse et de la caisse claire ; lecture binaire façon Agostini.");
    lines.push("");
    lines.push("## Fonctionnement de l'application (à respecter dans tes conseils)");
    lines.push("- Le métronome joue TOUJOURS pendant une prise. Mode « direct » = retour visuel pendant le jeu ; mode « blind » (à l'aveugle) = aucun retour visuel, mais le clic est toujours là.");
    lines.push("- Phases d'un exercice : découverte (direct, retour complet) -> consolidation (direct, seule la régularité s'affiche) -> validation (une prise blind ; si score >= seuil, le tempo monte). L'application gère ces passages seule : ne propose pas de les contourner.");
    lines.push("- Un « bloc » de séance = un exercice du catalogue travaillé quelques minutes à son tempo de travail actuel.");
    lines.push("");

    lines.push("## Règles de notation alphaTex (corps des exercices)");
    lines.push("- Pads : K grosse caisse, S caisse claire, SR cercle, H charleston fermée, HO charleston ouverte, HP charleston au pied, T1/T2/T3 toms, C crash, R ride, RB cloche de ride.");
    lines.push("- Durées : .4 noire, .8 croche, .16 double croche. Accords entre parenthèses : (K H).8. Silences : r.8.");
    lines.push("- Mesures en 4/4 terminées par « | » ; chaque mesure doit faire exactement 4 temps. Binaire uniquement : pas de triolets, pas de points.");
    lines.push("");

    lines.push("## Catalogue d'exercices (id | catégorie | niveau | titre | tempo départ→cible)");
    for (const ex of this.deps.catalog) {
      lines.push(
        `${ex.id} | ${ex.category} | ${ex.level} | ${ex.title} | ${ex.tempo.start}→${ex.tempo.target} BPM`,
      );
    }
    lines.push("");

    lines.push("## Progression des exercices commencés (phase, tempo courant, meilleur tempo validé, prises)");
    const takesByExercise = new Map<string, TakeRecord[]>();
    for (const take of this.deps.repo.listAll()) {
      const list = takesByExercise.get(take.exerciseId);
      if (list) list.push(take);
      else takesByExercise.set(take.exerciseId, [take]);
    }
    let started = 0;
    for (const ex of this.deps.catalog) {
      const exerciseTakes = takesByExercise.get(ex.id);
      if (!exerciseTakes || exerciseTakes.length === 0) continue;
      started++;
      const progress: ExerciseProgress = replayHistory(ex, exerciseTakes);
      lines.push(
        `${ex.id} | phase ${progress.phase} | currentBpm ${progress.currentBpm} | bestBpm ${progress.bestBpm ?? "—"} | prises ${progress.takes} | maîtrisé ${progress.mastered ? "oui" : "non"}`,
      );
    }
    if (started === 0) lines.push("(aucun exercice commencé)");
    lines.push("");

    lines.push("## 15 dernières prises (date | exercice | bpm | mode | score | biais | régularité | dérive)");
    lines.push("Convention des écarts : positif = joué EN RETARD (il traîne), négatif = joué EN AVANCE (il pousse). Reprends les libellés tels quels.");
    const recent = this.deps.repo.listRecent(15);
    if (recent.length === 0) lines.push("(aucune prise enregistrée)");
    else for (const take of recent) lines.push(formatTakeLine(take));

    return lines.join("\n");
  }

  /** Plan de séance pour une durée donnée. */
  async planSession(opts: { minutes: number }): Promise<SessionPlan> {
    const knownIds = new Set(this.deps.catalog.map((ex) => ex.id));
    const demand = [
      `Prépare une séance d'environ ${opts.minutes} minutes pour aujourd'hui.`,
      "Choisis 3 à 6 blocs qui totalisent à peu près ce temps (chaque bloc dure entre 2 et 20 minutes), en utilisant uniquement des exerciseId du catalogue.",
      "Tiens compte du profil musical, de la progression et des dernières prises.",
    ].join("\n");
    return this.askValidated({
      kind: "plan",
      demand,
      schema: PLAN_SCHEMA,
      effort: "medium",
      maxTokens: 4000,
      validate: (value) => parsePlan(value, knownIds),
    });
  }

  /** Décision « exercice suivant » après une prise. */
  async nextStep(opts: {
    exerciseId: string;
    takeId?: number;
  }): Promise<NextStep> {
    const knownIds = new Set(this.deps.catalog.map((ex) => ex.id));
    const ex = this.deps.catalog.find((item) => item.id === opts.exerciseId);
    if (!ex) throw new Error(`exercice inconnu : ${opts.exerciseId}`);

    const progress = replayHistory(
      ex,
      this.deps.repo.listByExercise(ex.id),
    );
    const lines = [
      `L'élève vient de jouer l'exercice ${ex.id} et tu dois décider de la suite.`,
      `Exercice : ${ex.id} | ${ex.category} | niveau ${ex.level} | ${ex.title}`,
      `Consigne : ${ex.focus}`,
      `Tempo : ${ex.tempo.start}→${ex.tempo.target} BPM (paliers +${ex.tempo.stepUp} / -${ex.tempo.stepDown})`,
      `Critère de réussite : score ≥ ${ex.pass.minScore} sur ${ex.pass.consecutive} prises consécutives`,
      `Phase de retour : ${
        progress.phase === "validation"
          ? "validation (prise à l'aveugle)"
          : progress.phase === "consolidation"
            ? "consolidation (retour simplifié)"
            : "découverte (retour direct complet)"
      }`,
      `Progression actuelle : phase ${progress.phase}, tempo courant ${progress.currentBpm} BPM, meilleur tempo validé ${progress.bestBpm ?? "—"} BPM, série de réussites ${progress.passStreak}, série d'échecs ${progress.failStreak}, maîtrisé ${progress.mastered ? "oui" : "non"}, ${progress.takes} prises.`,
      `Corps alphaTex de l'exercice : ${ex.body}`,
    ];

    if (opts.takeId !== undefined) {
      const stats = this.deps.repo.getStats(opts.takeId);
      if (stats) {
        lines.push(
          `Dernière prise (id ${opts.takeId}), statistiques complètes en JSON (perPad et perSixteenth inclus ; meanOffsetMs positif = en retard, négatif = en avance ; sixteenth 0..3 = positions 1, e, &, a du temps) :`,
        );
        lines.push(JSON.stringify(stats));
      } else {
        lines.push(
          `Dernière prise (id ${opts.takeId}) : statistiques indisponibles.`,
        );
      }
    }

    lines.push(
      "Choisis : continue (même exercice, éventuellement avec un bpm ou un mode ajustés), switch (autre exerciseId du catalogue) ou generate (nouvel exercice adapté dans l'objet generated).",
    );

    return this.askValidated({
      kind: "next",
      demand: lines.join("\n"),
      schema: NEXT_STEP_SCHEMA,
      effort: "low",
      maxTokens: 1500,
      validate: (value) => parseNextStep(value, knownIds),
    });
  }

  /** Génère un exercice alphaTex validé à partir d'une demande libre. */
  async generateExercise(opts: { request: string }): Promise<GeneratedExercise> {
    const demand = [
      "Crée un nouvel exercice de batterie pour la demande suivante :",
      opts.request,
      "Contraintes : binaire uniquement (croches et doubles croches, pas de triolet ni de point), en 4/4, jouable sur le kit TD-4 (pads K S SR H HO HP T1 T2 T3 C R RB).",
      "Le corps alphaTex doit contenir au moins une mesure ; chaque mesure fait exactement 4 temps et se termine par « | ».",
      "Titre, focus et sticking (si fourni) en français. level est un entier de 1 à 5. tempoStart et tempoTarget sont entre 30 et 260 BPM.",
    ].join("\n");
    return this.askValidated({
      kind: "generate",
      demand,
      schema: GENERATED_SCHEMA,
      effort: "medium",
      maxTokens: 4000,
      validate: parseGenerated,
    });
  }

  /** Bilan des prises depuis une date donnée. */
  async debrief(opts: { sinceIso: string }): Promise<Debrief> {
    const takes = this.deps.repo
      .listAll()
      .filter((take) => take.dateIso >= opts.sinceIso);
    const featured = takes.slice(-100);
    const lines = [
      `Rédige le bilan de la séance ou de la période commençant le ${opts.sinceIso}.`,
      featured.length === 0
        ? "Aucune prise enregistrée depuis cette date."
        : `Prises depuis cette date (${featured.length}) :\n${featured.map(formatTakeLine).join("\n")}`,
      "Appuie-toi aussi sur la progression et les 15 dernières prises du contexte.",
      "Sois bienveillant et direct, concret : points forts, points à travailler, objectif précis pour demain.",
    ].join("\n");
    return this.askValidated({
      kind: "debrief",
      demand: lines,
      schema: DEBRIEF_SCHEMA,
      effort: "medium",
      maxTokens: 1500,
      validate: parseDebrief,
    });
  }

  private parseResponse<T>(
    text: string,
    validate: (value: unknown) => ParseResult<T>,
  ): ParseResult<T> {
    let value: unknown;
    try {
      value = extractJson(text);
    } catch (error) {
      return {
        ok: false,
        errors: [error instanceof Error ? error.message : String(error)],
      };
    }
    return validate(value);
  }

  private async askValidated<T>(opts: AskOptions<T>): Promise<T> {
    const provider = this.deps.provider();
    const system = `${ROLE_PROMPT}\n\n${this.buildContext()}`;
    const baseUser = `${opts.demand}\n\nSchéma JSON attendu :\n${opts.schema}\n\nRéponds uniquement avec l'objet JSON, sans texte autour.`;
    const request: LlmRequest = {
      system,
      user: baseUser,
      maxTokens: opts.maxTokens,
      effort: opts.effort,
    };

    const first = await this.completeAndLog(provider, opts.kind, request);
    const firstParse = this.parseResponse(first.text, opts.validate);
    if (firstParse.ok) return firstParse.value;

    // Une seule relance, avec la réponse précédente et la liste des erreurs.
    const retryUser = `${baseUser}\n\nTa réponse précédente était invalide :\n${first.text.slice(0, 2000)}\n\nErreurs à corriger :\n${firstParse.errors.map((err) => `- ${err}`).join("\n")}\n\nRéponds uniquement avec un objet JSON valide.`;
    const second = await this.completeAndLog(provider, opts.kind, {
      ...request,
      user: retryUser,
    });
    const secondParse = this.parseResponse(second.text, opts.validate);
    if (secondParse.ok) return secondParse.value;

    throw new Error(
      `Réponse du coach invalide : ${secondParse.errors.join(" ; ")}`,
    );
  }

  private async completeAndLog(
    provider: LlmProvider,
    kind: CoachKind,
    req: LlmRequest,
  ): Promise<LlmResponse> {
    const start = Date.now();
    const dateIso = new Date().toISOString();
    try {
      const response = await provider.complete(req);
      const durationMs = Date.now() - start;
      const model = response.model || provider.model;
      this.deps.log.insert({
        dateIso,
        kind,
        provider: provider.name,
        model,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        cacheReadTokens: response.usage.cacheReadTokens,
        costUsd: estimateCostUsd(provider.name, model, response.usage),
        durationMs,
        ok: true,
        error: null,
        requestExcerpt: excerpt(req.user),
        responseExcerpt: excerpt(response.text),
      });
      return response;
    } catch (error) {
      const durationMs = Date.now() - start;
      const err = error instanceof Error ? error : new Error(String(error));
      this.deps.log.insert({
        dateIso,
        kind,
        provider: provider.name,
        model: provider.model,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: 0,
        durationMs,
        ok: false,
        error: err.message,
        requestExcerpt: excerpt(req.user),
        responseExcerpt: null,
      });
      throw err;
    }
  }
}
