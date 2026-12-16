/**
 * Client-safe helpers for the AI settings: which provider an API key belongs to (by its prefix) and the
 * recommended default model when a fresh list arrives. No Node imports.
 */
export type DetectedProvider = "anthropic" | "openai" | "gemini" | "openrouter" | "groq";

/** sk-ant- → Anthropic, AIza → Gemini, sk-or- → OpenRouter, gsk_ → Groq, other sk- → OpenAI. Order matters. */
export function detectProvider(key: string): DetectedProvider | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("AIza")) return "gemini";
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("gsk_")) return "groq";
  if (k.startsWith("sk-")) return "openai";
  return null;
}

export type CostTier = "budget" | "balanced" | "premium";

/** Name tokens ("claude-sonnet-5-5" → claude, sonnet, 5, 5). Whole tokens only, so "pro" never matches "preview". */
const tokens = (id: string) => id.toLowerCase().split(/[^a-z0-9]+/);
const PREMIUM = new Set(["opus", "fable", "astra", "pro", "cyber"]);
const BALANCED = new Set(["sonnet", "sol"]);
const BUDGET = new Set(["haiku", "flash", "luna", "nano", "mini"]);

/** Cost tier from the model family name; premium wins when a name mixes families. null = unknown family (no tag). */
export function costTier(id: string): CostTier | null {
  const t = tokens(id);
  if (t.some((x) => PREMIUM.has(x))) return "premium";
  if (t.some((x) => BALANCED.has(x))) return "balanced";
  if (t.some((x) => BUDGET.has(x))) return "budget";
  return null;
}

export const COST_TAG: Record<CostTier, string> = {
  budget: "⚡ Budget",
  balanced: "⭐ Recommended (balanced)",
  premium: "💎 Premium (frontier)",
};

/** True when the model name contains one of these family words as a whole token. */
export const nameHas = (id: string, ...words: string[]) => tokens(id).some((x) => words.includes(x));
const has = nameHas;
const notPremium = (id: string) => costTier(id) !== "premium";

/**
 * Cost-safe default model: never a premium (opus / fable / astra / pro / cyber) model unless nothing else is listed.
 * Lists arrive newest first (Anthropic's order; others sorted by version), so the first match is the newest.
 *   Anthropic: newest Sonnet · OpenAI: newest "sol" or "mini" · Gemini: newest Flash (full Flash before Flash-Lite)
 *   Ollama: the first local model · OpenRouter / Groq: their balanced defaults
 */
const PICKERS: Record<string, ((m: string) => boolean)[]> = {
  anthropic: [(m) => has(m, "sonnet") && notPremium(m), (m) => has(m, "haiku")],
  openai: [(m) => has(m, "sol", "mini") && notPremium(m), (m) => has(m, "nano", "luna")],
  gemini: [(m) => has(m, "flash") && !has(m, "lite") && notPremium(m), (m) => has(m, "flash") && notPremium(m)],
  openrouter: [(m) => m === "openrouter/auto"],
  groq: [(m) => /^llama-3\.3-70b/.test(m), (m) => m === "openai/gpt-oss-120b", (m) => /^llama/.test(m)],
  ollama: [],
};

export function recommendedModel(provider: string, models: string[]): string {
  const list = models.filter(Boolean);
  for (const pick of PICKERS[provider] ?? []) {
    const hit = list.find(pick);
    if (hit) return hit;
  }
  return list.find(notPremium) ?? list[0] ?? "";
}
