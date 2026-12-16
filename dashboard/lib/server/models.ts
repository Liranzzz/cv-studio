import Anthropic from "@anthropic-ai/sdk";
import { readEnvLocal } from "./envLocal";
import { ollamaModels, PROVIDERS, type Provider } from "./llm";

/**
 * Live model lists straight from each provider's API ("Refresh list" in Settings → AI). Runs on the server so API keys
 * never reach the browser (Anthropic also blocks browser calls). Returns model IDs, newest-looking first.
 */
const TIMEOUT = 8000;

/** Key + base URL: the entered values first, else what's saved (env / .env.local). */
function credentialsFor(provider: Provider, override: { key?: string; baseURL?: string }) {
  const p = PROVIDERS[provider] as { keyEnv?: string; baseUrlEnv?: string; baseURL?: string };
  const env: Record<string, string | undefined> = { ...process.env, ...readEnvLocal() };
  const key = override.key?.trim() || (p.keyEnv ? env[p.keyEnv] : "") || "";
  const baseURL = override.baseURL?.trim() || (p.baseUrlEnv ? env[p.baseUrlEnv] : "") || p.baseURL || "";
  return { key, baseURL: baseURL.replace(/\/+$/, "") };
}

/** OpenAI's /v1/models mixes everything; keep chat/reasoning models only. */
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;
const OPENAI_NOT_CHAT = /(embedding|tts|whisper|dall-e|image|audio|realtime|transcribe|search|moderation|instruct|codex-mini|computer-use|-diarize)/;

/** Higher versions first ("gpt-5.1" before "gpt-5", "gemini-2.5-pro" before "gemini-2.0-flash"); dated snapshots after their alias. */
function sortModels(ids: string[]): string[] {
  const dated = (s: string) => /-\d{4}-?\d{2}-?\d{2}$|-\d{8}$|-\d{3}$|-preview|-exp/.test(s);
  return [...new Set(ids)].sort((a, b) => Number(dated(a)) - Number(dated(b)) || b.localeCompare(a, "en", { numeric: true }));
}

async function getJson(url: string, headers: Record<string, string>, who: string) {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
  } catch {
    throw new Error(`Couldn't reach ${who}. Check your internet connection and try again.`);
  }
  if (res.status === 401 || res.status === 403 || (res.status === 400 && who === "Google Gemini")) throw new Error(`${who} rejected this API key. Check that it's correct and active.`);
  if (!res.ok) throw new Error(`${who} answered ${res.status} while listing models.`);
  return res.json() as Promise<Record<string, unknown>>;
}

export async function listModels(provider: Provider, override: { key?: string; baseURL?: string } = {}): Promise<string[]> {
  const { key, baseURL } = credentialsFor(provider, override);
  const needKey = (who: string) => {
    if (!key) throw new Error(`Enter your ${who} API key first.`);
  };
  switch (provider) {
    case "anthropic": {
      needKey("Anthropic");
      const client = new Anthropic({ apiKey: key, timeout: TIMEOUT, maxRetries: 0 });
      const ids: string[] = [];
      try {
        for await (const m of client.models.list({ limit: 100 })) ids.push(m.id);
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Error("Anthropic rejected this API key. Check that it's correct and active.");
        throw new Error(`Couldn't list Anthropic models: ${(e as Error).message}`);
      }
      return ids; // already newest first
    }
    case "openai": {
      needKey("OpenAI");
      const data = await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${key}` }, "OpenAI");
      const ids = ((data.data as { id: string }[]) ?? []).map((m) => m.id).filter((id) => OPENAI_CHAT.test(id) && !OPENAI_NOT_CHAT.test(id));
      const family = (id: string) => (id.startsWith("gpt-") ? 0 : id.startsWith("chatgpt-") ? 2 : 1); // GPT, then o-series reasoning, then chatgpt-*
      return sortModels(ids).sort((a, b) => family(a) - family(b));
    }
    case "gemini": {
      needKey("Gemini");
      // Key in a header (not the URL) so it never lands in logs.
      const data = await getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key }, "Google Gemini");
      const ids = ((data.models as { name: string; supportedGenerationMethods?: string[] }[]) ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""))
        .filter((id) => /^gemini-/.test(id) && !/(embedding|image|tts|aqa|live)/.test(id));
      return sortModels(ids);
    }
    case "ollama":
      return ollamaModels(baseURL || PROVIDERS.ollama.baseURL);
    case "openrouter":
    case "groq":
    case "custom": {
      if (provider !== "custom") needKey(PROVIDERS[provider].label);
      if (!baseURL) throw new Error("Enter the endpoint's base URL first.");
      const data = await getJson(`${baseURL}/models`, key ? { Authorization: `Bearer ${key}` } : {}, PROVIDERS[provider].label);
      const ids = ((data.data as { id: string }[]) ?? []).map((m) => m.id).filter((id) => !/(whisper|tts|embed|guard|distil)/i.test(id));
      return provider === "openrouter" ? ["openrouter/auto", ...ids.filter((i) => i !== "openrouter/auto")] : sortModels(ids);
    }
    default:
      return [...PROVIDERS[provider].models];
  }
}
