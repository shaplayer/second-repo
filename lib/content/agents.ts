import { OpenRouter, tool } from "@openrouter/agent";
import {
  type ContentDb, type ContentPeriod, type ContentSummary, type SocialDrafts,
} from "../data/content";
import { object, socialTools, summaryTools, type ContentTool } from "./tools";
import { SAFETY, SOCIAL_SCHEMA, SUMMARY_SCHEMA } from "./constants";

export function contentPeriod(mode: string, end = new Date()): ContentPeriod {
  if (mode !== "hourly" && mode !== "daily" && mode !== "weekly") throw new Error("period must be hourly, daily, or weekly.");
  if (!Number.isFinite(end.getTime())) throw new Error("The period end is not a valid timestamp.");
  const hours = mode === "hourly" ? 1 : mode === "daily" ? 24 : 168;
  const start = new Date(end.getTime() - hours * 3_600_000);
  if (!Number.isFinite(start.getTime())) throw new Error("The period start is not a valid timestamp.");
  return { start: start.toISOString(), end: end.toISOString() };
}

export function openRouterAgent(): { model: string; client: OpenRouter } {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = process.env.OPENROUTER_CONTENT_MODEL?.trim() || process.env.OPENROUTER_SUMMARY_MODEL?.trim();
  if (!apiKey || !model) throw new Error("Set OPENROUTER_API_KEY and OPENROUTER_CONTENT_MODEL (or OPENROUTER_SUMMARY_MODEL).");
  return { model, client: new OpenRouter({ apiKey, timeoutMs: 60_000, retryConfig: { strategy: "none" } }) };
}

async function runAgent(
  client: OpenRouter, model: string, system: string, prompt: string,
  tools: readonly ContentTool[], schema: Record<string, unknown>, signal: AbortSignal, requiredTools: string[] = [],
  evidenceReady?: () => boolean,
): Promise<unknown> {
  let calls = 0;
  let toolChars = 0;
  const usedTools = new Set<string>();
  const controller = new AbortController();
  const runSignal = AbortSignal.any([signal, controller.signal]);
  const toolChoice = () => {
    if (evidenceReady) {
      if (!usedTools.has("searchArticles")) return { type: "function", name: "searchArticles" } as const;
      if (!evidenceReady()) {
        const reads = [
          { type: "function", name: "getArticles" },
          { type: "function", name: "getExistingSummaries" },
        ] as const;
        const tools = usedTools.has("getArticles") || usedTools.has("getExistingSummaries")
          ? [{ type: "function" as const, name: "searchArticles" }, ...reads]
          : [...reads];
        return { type: "allowed_tools", mode: "required", tools } as const;
      }
    }
    const missing = requiredTools.find((name) => !usedTools.has(name));
    return missing ? { type: "function", name: missing } as const : "auto" as const;
  };
  const agentTools = tools.map((item) => {
    const definition = item.function;
    return tool({
      name: definition.name,
      description: definition.description,
      inputSchema: definition.inputSchema,
      // SDK request callbacks resolve before tool execution; nextTurnParams sees the completed read.
      nextTurnParams: { toolChoice },
      execute: async (args) => {
        console.dir({
          event: "tool:start",
          name: definition.name,
          args,
        }, { depth: null });
        try {
          runSignal.throwIfAborted();
          if (++calls > 12) throw new Error("Agent exceeded the 12-tool-call limit.");
          if (evidenceReady && (definition.name === "getArticles" || definition.name === "getExistingSummaries") && !usedTools.has("searchArticles")) {
            throw new Error("Agent must search articles before reading evidence.");
          }
          const result = await definition.execute(args);
          runSignal.throwIfAborted();
          toolChars += JSON.stringify(result).length;
          if (toolChars > 240_000) throw new Error("Agent exceeded the retrieved-context budget.");
          usedTools.add(definition.name);
          return result;
        } catch (error) {
          controller.abort(error);
          throw error;
        }
      },
    });
  });
  runSignal.throwIfAborted();
  const result = client.callModel({
    model, input: prompt, instructions: `${SAFETY}\n${system}`, tools: agentTools,
    toolChoice: toolChoice(),
    maxOutputTokens: 4000, text: { format: { type: "json_schema", name: "content", strict: true, schema } },
    signal: runSignal, stopWhen: ({ steps }) => steps.length >= 5, allowFinalResponse: false,
    strictFinalResponse: true, toolConcurrency: 1,
    hooks: { PostToolUseFailure: [{ handler: ({ error }) => controller.abort(error) }] },
  }, { timeoutMs: 60_000 });
  const response = await result.getResponse();
  runSignal.throwIfAborted();
  if (response.status !== "completed" || response.error || response.incompleteDetails) {
    throw new Error(`Agent failed or returned an incomplete response (${response.status}).`);
  }
  if (response.output.some((item) => item.type === "function_call")) {
    throw new Error("Agent stopped with unresolved tool calls or exceeded the six-model-call limit.");
  }
  if (response.output.some((item) => item.type === "message" && item.content.some((part) => part.type === "refusal"))) {
    throw new Error("Agent refused the request.");
  }
  const missing = requiredTools.filter((name) => !usedTools.has(name));
  if (missing.length) throw new Error(`Agent did not read its required evidence tools: ${missing.join(", ")}.`);
  if (evidenceReady && !evidenceReady()) throw new Error("No permitted source text was retrieved; no content was saved.");
  const text = await result.getText();
  if (!text) throw new Error("Agent returned no final JSON content.");
  return JSON.parse(text);
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Expected non-empty text of at most ${max} characters.`);
  return value.trim();
}

function sourceIds(value: unknown, allowed: Set<string>): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20 ||
      value.some((id) => typeof id !== "string" || !allowed.has(id))) throw new Error("Content cites missing or unread evidence.");
  return [...new Set<string>(value)];
}

function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const result = object(value);
  if (Object.keys(result).length !== keys.length || keys.some((key) => !(key in result))) throw new Error("Content has an unexpected output shape.");
  return result;
}

function parseSummary(value: unknown, allowed: Set<string>): ContentSummary {
  const result = exact(value, ["headline", "points", "gaps"]);
  if (!Array.isArray(result.points) || result.points.length < 1 || result.points.length > 10 ||
      !Array.isArray(result.gaps) || result.gaps.length > 20) throw new Error("Summary points or gaps are invalid.");
  return {
    headline: text(result.headline, 200),
    points: result.points.map((value) => {
      const point = exact(value, ["text", "sourceIds"]);
      return { text: text(point.text, 1500), sourceIds: sourceIds(point.sourceIds, allowed) };
    }),
    gaps: result.gaps.map((gap) => text(gap, 1000)),
  };
}

function parseSocial(value: unknown, allowed: Set<string>): SocialDrafts {
  console.log("[parseSocial]", value);
  const result = exact(value, ["x", "reddit"]);
  const x = exact(result.x, ["text", "sourceIds"]);
  const reddit = exact(result.reddit, ["title", "body", "sourceIds"]);
  const xText = text(x.text, 280);
  // ASCII-only drafts keep X's weighted limit deterministic; short URLs still cost 23.
  if (/[^\x20-\x7e\n]/.test(xText) || xText.replace(/https?:\/\/\S+/g, (url) => "x".repeat(Math.max(23, url.length))).length > 280) {
    throw new Error("X draft must be ASCII and fit the 280-character weighted limit.");
  }
  const drafts = {
    x: { text: xText, sourceIds: sourceIds(x.sourceIds, allowed) },
    reddit: { title: text(reddit.title, 300), body: text(reddit.body, 6000), sourceIds: sourceIds(reddit.sourceIds, allowed) },
  };
  return drafts;
}

type GenerateContentOptions = {
  model: string; client: OpenRouter; signal?: AbortSignal;
};

export async function generateContent(
  db: ContentDb,
  mode: string,
  options: GenerateContentOptions & { end?: Date },
) {
  return runContentGeneration(db, contentPeriod(mode, options.end), options, mode);
}

export function generateContentForPeriod(
  db: ContentDb,
  period: ContentPeriod,
  options: GenerateContentOptions,
) {
  return runContentGeneration(db, period, options);
}

async function runContentGeneration(
  db: ContentDb,
  requestedPeriod: ContentPeriod,
  options: GenerateContentOptions,
  mode?: string,
) {
  const start = new Date(requestedPeriod.start);
  const end = new Date(requestedPeriod.end);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    throw new Error("The period start and end must be valid timestamps.");
  }
  if (start.getTime() >= end.getTime()) throw new Error("The period start must be before the period end.");
  const period = { start: start.toISOString(), end: end.toISOString() };
  const signal = AbortSignal.any([AbortSignal.timeout(180_000), ...(options.signal ? [options.signal] : [])]);
  console.log("[generateContent] period:", period);
  const retrieval = summaryTools(db, period);
  const raw = await runAgent(options.client, options.model,
    `Agent 1: search articles between ${period.start} and ${period.end}. Read permitted original text with getArticles, or stored secondary summaries with getExistingSummaries. Pass no more than 5 IDs per read call; split larger lists into separate calls. Use hasText and hasSummary from search results to choose the read tool. Generate the digest only after retrieving supporting evidence.`,
    `Generate a ${mode ? `${mode} ` : ""}news digest for [${period.start}, ${period.end}).`,
    retrieval.tools, SUMMARY_SCHEMA, signal, ["searchArticles"], () => retrieval.evidence.size > 0);
  if (!retrieval.evidence.size) throw new Error("No permitted source text was retrieved; no content was generated.");
  const summary = parseSummary(raw, new Set(retrieval.evidence.keys()));
  const cited = new Set(summary.points.flatMap((point) => point.sourceIds));
  const evidence = [...retrieval.evidence.values()].filter((article) => cited.has(article.id));
  console.log("[generateContent] evidence:", evidence);
  signal.throwIfAborted();
  const drafts = parseSocial(await runAgent(options.client, options.model,
    `Agent 2: read the parsed digest with getGeneratedSummary. Create separate, editable X and Reddit drafts focused on brief headlines from its points. Add a short explanatory sentence only when useful. If needed, use getSummaryEvidence to check the associated cited source text; distinguish original text from existing summaries. Do not introduce unsupported facts. Cite only sourceIds supporting each draft. Do not access the database. X must be ASCII and fit 280 characters including URLs. Include "AI-generated. Can contain mistakes." in the X text and Reddit body.`,
    "Create headline-focused social drafts from the generated digest.",
    socialTools(summary, evidence), SOCIAL_SCHEMA, signal,
    ["getGeneratedSummary"]), cited);
  if (!drafts.x.text.includes("AI-generated. Can contain mistakes.") || !drafts.reddit.body.includes("AI-generated. Can contain mistakes.")) {
    throw new Error("Social drafts are missing the AI disclosure.");
  }
  return { period, summary, evidence, drafts };
}
