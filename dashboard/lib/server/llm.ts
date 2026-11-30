import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { readEnvLocal } from "./envLocal";

/**
 * Bring-your-own-key AI layer used by every generation in the dashboard (CV tailoring, cover letter,
 * outreach note, Gmail classification, CV import, past-application extraction).
 * Settings live in dashboard/.env.local: AI_PROVIDER (anthropic | openai), AI_MODEL, ANTHROPIC_API_KEY / OPENAI_API_KEY.
 * With nothing configured it uses Anthropic with ANTHROPIC_API_KEY from the environment (the original setup).
 */
export type Provider = "anthropic" | "openai";
export const DEFAULT_MODELS: Record<Provider, string> = { anthropic: "claude-opus-5-5", openai: "gpt-5" };
export const MODEL_SUGGESTIONS: Record<Provider, string[]> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
  openai: ["gpt-5", "gpt-5-mini"],
};
// Models that accept the server-side refusal fallback ("fallbacks": "default").
const FALLBACK_MODELS = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5-1|fable-5-2)$/;

export function aiSettings() {
  const env = { ...process.env, ...readEnvLocal() };
  const provider: Provider = env.AI_PROVIDER === "openai" ? "openai" : "anthropic";
  const key = provider === "openai" ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  return { provider, model: env.AI_MODEL || DEFAULT_MODELS[provider], key: key || "", hasKey: Boolean(key) };
}

export type LlmRequest = {
  prompt: string;
  system?: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  schema?: Record<string, unknown>; // JSON schema -> the reply is JSON matching it
};

async function anthropicText(req: LlmRequest, model: string, key: string): Promise<string> {
  const client = new Anthropic(key ? { apiKey: key } : {});
  // Streaming + finalMessage() keeps long generations clear of HTTP timeouts.
  const stream = client.beta.messages.stream({
    model,
    max_tokens: req.maxTokens ?? 64000,
    ...(FALLBACK_MODELS.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    output_config: {
      effort: req.effort ?? "high",
      ...(req.schema ? { format: { type: "json_schema" as const, schema: req.schema } } : {}),
    },
    ...(req.system ? { system: req.system } : {}),
    messages: [{ role: "user", content: req.prompt }],
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === "refusal") throw new Error("The AI declined this request.");
  if (message.stop_reason === "max_tokens") throw new Error("The AI reply was cut off (max_tokens). Try again.");
  return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

async function openaiText(req: LlmRequest, model: string, key: string): Promise<string> {
  if (!key) throw new Error("No OpenAI API key. Add it in Profile & Settings ⚙️ → AI Provider.");
  const client = new OpenAI({ apiKey: key });
  const completion = await client.chat.completions.create({
    model,
    max_completion_tokens: Math.min(req.maxTokens ?? 32000, 32000),
    messages: [...(req.system ? [{ role: "system" as const, content: req.system }] : []), { role: "user" as const, content: req.prompt }],
    ...(req.schema ? { response_format: { type: "json_schema" as const, json_schema: { name: "result", schema: req.schema, strict: true } } } : {}),
  });
  const choice = completion.choices[0];
  if (choice?.finish_reason === "length") throw new Error("The AI reply was cut off (token limit). Try again.");
  if (choice?.message?.refusal) throw new Error(`The AI declined this request: ${choice.message.refusal}`);
  return choice?.message?.content ?? "";
}

/** Plain-text completion with the configured provider. */
export async function llmText(req: LlmRequest): Promise<string> {
  const { provider, model, key } = aiSettings();
  return provider === "openai" ? openaiText(req, model, key) : anthropicText(req, model, key);
}

/** JSON completion validated against `schema` by the provider (structured outputs). */
export async function llmJson<T>(req: LlmRequest & { schema: Record<string, unknown> }): Promise<T> {
  const text = await llmText(req);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("The AI returned invalid JSON.");
  }
}

/** "Test AI Connection": one tiny request with the given (or saved) settings. */
export async function testAi(override?: { provider?: Provider; model?: string; key?: string }) {
  const saved = aiSettings();
  const provider = override?.provider ?? saved.provider;
  const model = override?.model || (override?.provider && override.provider !== saved.provider ? DEFAULT_MODELS[provider] : saved.model);
  const key = override?.key || (provider === saved.provider ? saved.key : "");
  const req: LlmRequest = { prompt: "Reply with exactly: OK", maxTokens: 2000, effort: "low" };
  const reply = provider === "openai" ? await openaiText(req, model, key) : await anthropicText(req, model, key);
  return { ok: true, provider, model, reply: reply.trim().slice(0, 40) };
}
