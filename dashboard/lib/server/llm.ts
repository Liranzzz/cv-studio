import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { readEnvLocal, type EnvKey } from "./envLocal";

/**
 * Bring-your-own-key AI layer used by every generation in the dashboard (CV tailoring, cover letter,
 * outreach note, Gmail classification, CV import, past-application extraction).
 * Settings live in dashboard/.env.local: AI_PROVIDER, AI_MODEL, the provider's key and (Ollama / custom) base URL.
 * Anthropic uses its own SDK, "claude_cli" runs the local `claude -p` (Claude Pro/Max subscription), "manual" makes no
 * calls at all (the user copies prompts into a free web chat), and every other provider speaks the OpenAI-compatible API.
 * With nothing configured it uses Anthropic with ANTHROPIC_API_KEY from the environment (the original setup); without
 * any usable provider, CV generation falls back to manual copy-paste mode instead of failing (see aiMode()).
 */
type ProviderSpec = { label: string; kind?: "api" | "cli" | "manual"; keyEnv?: EnvKey; keyOptional?: boolean; keyUrl?: string; baseURL?: string; baseUrlEnv?: EnvKey; models: string[] };

export const PROVIDERS = {
  anthropic: {
    label: "Anthropic Claude",
    keyEnv: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/settings/keys",
    // The first entry is the default model when AI_MODEL is empty.
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-sonnet-4-6"],
  },
  openai: {
    label: "OpenAI",
    keyEnv: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    models: ["gpt-5", "gpt-5-mini"],
  },
  gemini: {
    label: "Google Gemini",
    keyEnv: "GEMINI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"],
  },
  openrouter: {
    label: "OpenRouter (many models, one key)",
    keyEnv: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    baseURL: "https://openrouter.ai/api/v1",
    models: ["openrouter/auto"],
  },
  groq: {
    label: "Groq (fast inference)",
    keyEnv: "GROQ_API_KEY",
    keyUrl: "https://console.groq.com/keys",
    baseURL: "https://api.groq.com/openai/v1",
    models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  },
  ollama: {
    label: "Ollama (local, free, offline)",
    baseUrlEnv: "OLLAMA_BASE_URL",
    baseURL: "http://localhost:11434/v1",
    models: ["llama3.2", "qwen2.5:14b", "mistral"],
  },
  custom: {
    label: "Custom OpenAI-compatible endpoint",
    keyEnv: "CUSTOM_API_KEY",
    keyOptional: true,
    baseUrlEnv: "CUSTOM_BASE_URL",
    models: [],
  },
  claude_cli: {
    label: "Claude Code CLI (uses your Claude Pro/Max subscription)",
    kind: "cli",
    models: ["", "sonnet", "opus", "haiku"], // "" = the CLI's default model
  },
  manual: {
    label: "No API key (manual copy-paste AI, free)",
    kind: "manual",
    models: [],
  },
} satisfies Record<string, ProviderSpec>;

export type Provider = keyof typeof PROVIDERS;
const spec = (p: Provider): ProviderSpec => PROVIDERS[p];

export const isProvider = (p: unknown): p is Provider => typeof p === "string" && Object.hasOwn(PROVIDERS, p);
export const defaultModel = (p: Provider) => spec(p).models[0] ?? "";
export const keyEnvOf = (p: Provider) => spec(p).keyEnv;
export const baseUrlEnvOf = (p: Provider) => spec(p).baseUrlEnv;

/** Provider list for the Settings UI (no secrets). */
export const providerOptions = () =>
  (Object.keys(PROVIDERS) as Provider[]).map((id) => {
    const p = spec(id);
    return { id, label: p.label, kind: p.kind ?? "api", hasKeyField: Boolean(p.keyEnv), keyOptional: Boolean(p.keyOptional), hasBaseUrl: Boolean(p.baseUrlEnv), defaultBaseUrl: p.baseURL ?? "", keyUrl: p.keyUrl ?? "", models: p.models };
  });

// Models that accept the server-side refusal fallback ("fallbacks": "default").
/** Per-request timeout for every API provider: generous, because a full CV tailoring can stream for minutes. */
const LLM_TIMEOUT_MS = 600_000;

// Models that take adaptive thinking. Sonnet / Opus 4.6 only think when it is requested explicitly; on the 5.x models it is
// the default anyway. Older models (e.g. Haiku 4.5) would reject it, so a custom AI_MODEL outside this list gets none.
const ADAPTIVE_THINKING_MODELS = /^claude-(sonnet-4-6|opus-4-[678]|opus-5|sonnet-5|haiku-5|fable-5|mythos-5)/;

const FALLBACK_MODELS = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5-1|fable-5-2)$/;

type Env = Record<string, string | undefined>;
type Resolved = { provider: Provider; model: string; key: string; baseURL: string };

const fullEnv = (): Env => ({ ...process.env, ...readEnvLocal() });

function resolve(provider: Provider, env: Env, model?: string): Resolved {
  const p = spec(provider);
  return {
    provider,
    model: model || defaultModel(provider),
    key: (p.keyEnv && env[p.keyEnv]) || "",
    baseURL: (p.baseUrlEnv && env[p.baseUrlEnv]) || p.baseURL || "",
  };
}

/** The `claude` executable, if installed. The dashboard's PATH often lacks npm/Homebrew bin dirs, so check those too. */
export function claudeBin(): string | null {
  const home = os.homedir();
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), path.join(home, ".claude", "local"), path.join(home, ".local", "bin"), path.join(home, ".npm-global", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of dirs.filter(Boolean)) {
    const bin = path.join(dir, "claude");
    try {
      fs.accessSync(bin, fs.constants.X_OK);
      return bin;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/** Ready to call: key present where required; custom also needs a base URL and a model; the CLI must be installed. */
function isReady(r: Resolved) {
  const p = spec(r.provider);
  if (p.kind === "manual") return true;
  if (p.kind === "cli") return claudeBin() !== null;
  if (p.keyEnv && !p.keyOptional && !r.key) return false;
  return r.provider !== "custom" || Boolean(r.baseURL && r.model);
}

/**
 * Task-based routing. cv_tailoring (and every task without its own setting: Gmail classification, CV import…) uses
 * AI_PROVIDER / AI_MODEL. interview_analysis (Interview Prep + Post-Interview Review) uses TASK_ANALYSIS_PROVIDER /
 * TASK_ANALYSIS_MODEL when "Route tasks separately" is on (AI_ROUTE_TASKS=1) and that provider is ready; otherwise it
 * falls back to the main provider, so a missing key never breaks a feature. Audio transcription is routed in
 * interviewReview.ts (TASK_AUDIO_ENGINE).
 */
export type AiTask = "cv_tailoring" | "interview_analysis";

export function aiSettings(task?: AiTask) {
  const env = fullEnv();
  const provider: Provider = isProvider(env.AI_PROVIDER) ? env.AI_PROVIDER : "anthropic";
  const main = resolve(provider, env, env.AI_MODEL);
  let r = main;
  if (task === "interview_analysis" && env.AI_ROUTE_TASKS === "1" && isProvider(env.TASK_ANALYSIS_PROVIDER)) {
    const routed = resolve(env.TASK_ANALYSIS_PROVIDER, env, env.TASK_ANALYSIS_MODEL);
    if (isReady(routed)) r = routed;
  }
  // hasKey means "set up": the provider can be called (Ollama needs no key) or manual mode was chosen on purpose.
  return { ...r, hasKey: isReady(r), label: spec(r.provider).label };
}

/**
 * "auto": generations call the provider. "manual": nothing is callable (manual mode chosen, or no key configured yet),
 * so CV generation prepares the folder + prompt for copy-paste instead of failing.
 */
export function aiMode(task?: AiTask): "auto" | "manual" {
  const ai = aiSettings(task);
  return ai.provider !== "manual" && ai.hasKey ? "auto" : "manual";
}

export const MANUAL_MODE_ERROR = "This step needs an AI provider. You're in Manual (copy-paste) mode: connect a provider in Profile & Settings ⚙️ → AI Provider. Free options: a Gemini or Groq key, local Ollama, or the Claude Code CLI.";

export type LlmRequest = {
  prompt: string;
  system?: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  schema?: Record<string, unknown>; // JSON schema -> the reply is JSON matching it
  task?: AiTask; // which task's provider runs it (default: the main / cv_tailoring provider)
};

async function anthropicText(req: LlmRequest, model: string, key: string): Promise<string> {
  // 10-minute request timeout (the SDK default, made explicit): long CV generations stream for several minutes.
  const client = new Anthropic({ ...(key ? { apiKey: key } : {}), timeout: LLM_TIMEOUT_MS });
  // Streaming + finalMessage() keeps long generations clear of HTTP timeouts.
  const stream = client.beta.messages.stream({
    model,
    max_tokens: req.maxTokens ?? 64000,
    ...(FALLBACK_MODELS.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    ...(ADAPTIVE_THINKING_MODELS.test(model) ? { thinking: { type: "adaptive" as const } } : {}),
    output_config: {
      effort: req.effort ?? "high",
      ...(req.schema ? { format: { type: "json_schema" as const, schema: req.schema } } : {}),
    },
    ...(req.system ? { system: req.system } : {}),
    messages: [{ role: "user", content: req.prompt }],
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === "refusal") {
    // Say which safety category declined and why (stop_details), so the cause is visible instead of a generic message.
    const d = message.stop_details;
    console.error("[llm] refusal", { model: message.model, category: d?.category ?? null, explanation: d?.explanation ?? null });
    throw new Error(`The AI declined this request${d?.category ? ` (safety category: ${d.category})` : ""}${d?.explanation ? `: ${d.explanation}` : "."}`);
  }
  if (message.stop_reason === "max_tokens") throw new Error("The AI reply was cut off (max_tokens). Try again.");
  return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

/** OpenAI and every OpenAI-compatible provider (Gemini, OpenRouter, Groq, Ollama, custom). */
async function compatText(req: LlmRequest, r: Resolved): Promise<string> {
  const p = spec(r.provider);
  if (p.keyEnv && !p.keyOptional && !r.key) throw new Error(`No ${p.label} API key. Add it in Profile & Settings ⚙️ → AI Provider.`);
  if (!r.model) throw new Error("No model name set. Add one in Profile & Settings ⚙️ → AI Provider.");
  const native = r.provider === "openai";
  const client = new OpenAI({
    timeout: LLM_TIMEOUT_MS,
    apiKey: r.key || "not-needed", // Ollama and some custom servers take no key, but the SDK requires a value
    ...(native ? {} : { baseURL: r.baseURL }),
    ...(r.provider === "openrouter" ? { defaultHeaders: { "X-Title": "CV Studio" } } : {}),
  });
  const limit = Math.min(req.maxTokens ?? 32000, native ? 32000 : 16000);
  const call = (prompt: string, structured: boolean) =>
    client.chat.completions.create({
      model: r.model,
      // Only OpenAI itself is guaranteed to know max_completion_tokens; compatible servers accept max_tokens.
      ...(native ? { max_completion_tokens: limit } : { max_tokens: limit }),
      messages: [...(req.system ? [{ role: "system" as const, content: req.system }] : []), { role: "user" as const, content: prompt }],
      ...(structured && req.schema ? { response_format: { type: "json_schema" as const, json_schema: { name: "result", schema: req.schema, strict: native } } } : {}),
    });
  let completion;
  try {
    completion = await call(req.prompt, true);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (!native && req.schema && (status === 400 || status === 422)) {
      // Not every model behind a compatible endpoint supports structured outputs: retry once with the schema in the prompt.
      completion = await call(`${req.prompt}\n\nReply with only a JSON object (no prose, no code fences) matching this JSON schema:\n${JSON.stringify(req.schema)}`, false);
    } else if (r.provider === "ollama" && status === undefined) {
      throw new Error(`Cannot reach Ollama at ${r.baseURL}. Open the Ollama app or run \`ollama serve\` in Terminal.`);
    } else if (r.provider === "ollama" && status === 404) {
      throw new Error(notPulled(r.model));
    } else throw e;
  }
  const choice = completion.choices[0];
  if (choice?.finish_reason === "length") throw new Error("The AI reply was cut off (token limit). Try again.");
  if (choice?.message?.refusal) throw new Error(`The AI declined this request: ${choice.message.refusal}`);
  return choice?.message?.content ?? "";
}

/**
 * Context window for local Ollama models. Ollama's default (2K-4K tokens, depending on version) silently truncates
 * Master_CV.md + the job description + the rules from the start of the prompt.
 */
const OLLAMA_NUM_CTX = 16384;

/**
 * Ollama through its native /api/chat. The OpenAI-compatible /v1 endpoint ignores `options`, so `num_ctx` can only
 * be set here. Structured output: the JSON schema goes in `format`.
 */
async function ollamaText(req: LlmRequest, r: Resolved): Promise<string> {
  if (!r.model) throw new Error("No model name set. Add one in Profile & Settings ⚙️ → AI Provider.");
  let res: Response;
  try {
    res = await fetch(`${ollamaRoot(r.baseURL)}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      body: JSON.stringify({
        model: r.model,
        stream: false,
        messages: [...(req.system ? [{ role: "system", content: req.system }] : []), { role: "user", content: req.prompt }],
        ...(req.schema ? { format: req.schema } : {}),
        options: { num_ctx: OLLAMA_NUM_CTX, num_predict: Math.min(req.maxTokens ?? 16000, 16000) },
      }),
    });
  } catch (e) {
    if ((e as Error).name === "TimeoutError") throw new Error(`Ollama didn't answer within ${LLM_TIMEOUT_MS / 60000} minutes. Try a smaller model.`);
    throw new Error(`Cannot reach Ollama at ${r.baseURL}. Open the Ollama app or run \`ollama serve\` in Terminal.`);
  }
  const body = (await res.json().catch(() => ({}))) as { message?: { content?: string }; done_reason?: string; error?: string };
  if (res.status === 404) throw new Error(notPulled(r.model));
  if (!res.ok) throw new Error(`Ollama error (${res.status}): ${body.error ?? res.statusText}`);
  if (body.done_reason === "length") throw new Error("The AI reply was cut off (token limit). Try again.");
  return body.message?.content ?? "";
}

/** Ollama's native API root ("http://localhost:11434/v1" -> "http://localhost:11434"). */
const ollamaRoot = (baseURL: string) => baseURL.replace(/\/+$/, "").replace(/\/v1$/, "");

/** Models already pulled on this machine (GET /api/tags). Throws a human-readable error when Ollama isn't reachable. */
export async function ollamaModels(baseURL = PROVIDERS.ollama.baseURL): Promise<string[]> {
  let res: Response;
  try {
    res = await fetch(`${ollamaRoot(baseURL)}/api/tags`, { signal: AbortSignal.timeout(4000) });
  } catch {
    throw new Error(`Cannot reach Ollama at ${baseURL}. Open the Ollama app or run \`ollama serve\` in Terminal.`);
  }
  if (!res.ok) throw new Error(`Ollama at ${baseURL} answered ${res.status}. Is this an Ollama server URL?`);
  const data = (await res.json().catch(() => ({}))) as { models?: { name?: string }[] };
  return (data.models ?? []).map((m) => m.name ?? "").filter(Boolean);
}

const notPulled = (model: string) => `Model '${model}' is not downloaded yet. Run \`ollama pull ${model}\` in Terminal and try again.`;
/** "llama3.2" matches a pulled "llama3.2:latest". */
const hasModel = (pulled: string[], model: string) => pulled.some((m) => m === model || m === `${model}:latest`);

/** Run one prompt through the local Claude Code CLI (`claude -p`), billed to the user's Claude subscription. */
async function claudeCliText(req: LlmRequest, model: string): Promise<string> {
  const bin = claudeBin();
  if (!bin) throw new Error("Claude Code CLI not found. Install it (npm install -g @anthropic-ai/claude-code), run `claude` once in Terminal to sign in, then try again.");
  const prompt = req.schema ? `${req.prompt}\n\nReply with only a JSON object (no prose, no code fences) matching this JSON schema:\n${JSON.stringify(req.schema)}` : req.prompt;
  const args = ["-p", "--output-format", "text", "--tools", "", "--strict-mcp-config", "--no-session-persistence", ...(model ? ["--model", model] : []), ...(req.system ? ["--system-prompt", req.system] : [])];
  // Without these the CLI would bill an API key (from .env.local / the environment) instead of the subscription.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, CLAUDECODE: _nested, ...env } = process.env;
  return new Promise((resolve, reject) => {
    // Run outside ~/CV so the CLI doesn't load the project's CLAUDE.md a second time (the prompt already contains it).
    const proc = spawn(bin, args, { cwd: os.tmpdir(), env });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("The Claude Code CLI timed out after 10 minutes."));
    }, 600_000);
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start the Claude Code CLI: ${e.message}`));
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) return resolve(out);
      const detail = (err.trim() || out.trim()).split("\n").slice(-3).join(" ").slice(0, 300);
      reject(new Error(/log ?in|auth|credential/i.test(detail) ? `The Claude Code CLI isn't signed in. Run \`claude\` once in Terminal and sign in with your Claude Pro/Max account. (${detail})` : `The Claude Code CLI failed: ${detail || `exit code ${code}`}`));
    });
    proc.stdin.end(prompt);
  });
}

function callProvider(req: LlmRequest, r: Resolved): Promise<string> {
  if (r.provider === "manual") return Promise.reject(new Error(MANUAL_MODE_ERROR));
  if (r.provider === "claude_cli") return claudeCliText(req, r.model);
  if (r.provider === "ollama") return ollamaText(req, r);
  return r.provider === "anthropic" ? anthropicText(req, r.model, r.key) : compatText(req, r);
}

/** Plain-text completion with the configured provider. */
export async function llmText(req: LlmRequest): Promise<string> {
  return callProvider(req, aiSettings(req.task));
}

/** JSON completion: enforced by the provider where it supports structured outputs, else parsed from the reply. */
export async function llmJson<T>(req: LlmRequest & { schema: Record<string, unknown> }): Promise<T> {
  const text = (await llmText(req)).trim();
  // Prompt-based fallbacks may wrap the JSON in ```json fences or a sentence; take the outermost object.
  const body = text.startsWith("{") ? text : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error("The AI returned invalid JSON. Try again, or pick a model that supports structured output.");
  }
}

/** "Test Connection": one tiny request with the entered values, falling back to what's saved in .env.local. */
export async function testAi(override: { provider?: Provider; model?: string; key?: string; baseURL?: string } = {}) {
  const saved = aiSettings();
  const provider = override.provider ?? saved.provider;
  const r = resolve(provider, fullEnv(), override.model || (provider === saved.provider ? saved.model : ""));
  if (override.key) r.key = override.key;
  if (override.baseURL) r.baseURL = override.baseURL;
  if (provider === "custom" && !r.baseURL) throw new Error("Enter the endpoint's base URL (e.g. https://api.deepseek.com/v1).");
  if (provider === "manual") return { ok: true, provider, model: "", reply: "Manual mode makes no AI calls: you'll copy prompts into any free AI chat." };
  if (provider === "ollama") {
    // Check reachability and the model first, so the error says exactly what to do.
    const pulled = await ollamaModels(r.baseURL);
    if (!hasModel(pulled, r.model)) throw new Error(notPulled(r.model));
  }
  const reply = await callProvider({ prompt: "Reply with exactly: OK", maxTokens: 2000, effort: "low" }, r);
  return { ok: true, provider, model: r.model, reply: reply.trim().slice(0, 40) };
}
