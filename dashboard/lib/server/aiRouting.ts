import { maskKey, readEnvLocal, writeEnvLocal, type EnvKey } from "./envLocal";
import { PROVIDERS, aiMode, aiSettings, isProvider } from "./llm";
import type { AudioEngine, Connected, RouteProvider } from "../aiRouting";

/**
 * Multi-key vault + task routing storage (dashboard/.env.local). Keys for several providers can be saved side by side;
 * AI_PROVIDER / AI_MODEL remain the main (cv_tailoring) provider, so existing setups behave exactly as before.
 */
export const VAULT_PROVIDERS: RouteProvider[] = ["anthropic", "openai", "gemini", "ollama"];
const KEY_ENV: Record<Exclude<RouteProvider, "ollama">, EnvKey> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY" };
const AUDIO_ENGINES: AudioEngine[] = ["gemini", "openai", "local"];

const env = (): Record<string, string | undefined> => ({ ...process.env, ...readEnvLocal() });

async function ollamaReachable(baseURL: string) {
  try {
    const res = await fetch(`${baseURL.replace(/\/+$/, "").replace(/\/v1$/, "")}/api/tags`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Which providers can be used right now: a saved key (Anthropic / OpenAI / Gemini) or a reachable Ollama. */
export async function connectedProviders(): Promise<{ connected: Connected; masked: Partial<Record<RouteProvider, string>>; ollamaBaseUrl: string }> {
  const e = env();
  const masked: Partial<Record<RouteProvider, string>> = {};
  const connected: Connected = {};
  for (const p of ["anthropic", "openai", "gemini"] as const) {
    const k = e[KEY_ENV[p]]?.trim();
    connected[p] = Boolean(k);
    if (k) masked[p] = maskKey(k);
  }
  const ollamaBaseUrl = e.OLLAMA_BASE_URL?.trim() || PROVIDERS.ollama.baseURL;
  connected.ollama = await ollamaReachable(ollamaBaseUrl);
  return { connected, masked, ollamaBaseUrl };
}

export const keyCount = () => {
  const e = env();
  return (["anthropic", "openai", "gemini"] as const).filter((p) => e[KEY_ENV[p]]?.trim()).length;
};

export function routingSettings() {
  const e = env();
  const engine = AUDIO_ENGINES.includes(e.TASK_AUDIO_ENGINE as AudioEngine) ? (e.TASK_AUDIO_ENGINE as AudioEngine) : null;
  const main = aiSettings();
  const analysis = aiSettings("interview_analysis");
  return {
    enabled: e.AI_ROUTE_TASKS === "1",
    explicit: Boolean(e.AI_ROUTE_TASKS),
    saved: {
      cv_tailoring: { provider: main.provider, model: main.model },
      interview_analysis: isProvider(e.TASK_ANALYSIS_PROVIDER) ? { provider: e.TASK_ANALYSIS_PROVIDER, model: e.TASK_ANALYSIS_MODEL ?? "" } : null,
      audio_transcription: engine ? { engine, model: e.TASK_AUDIO_MODEL ?? "" } : null,
    },
    /** What actually runs now (after fallbacks for missing keys). */
    effective: { analysis: { provider: analysis.provider, label: analysis.label, model: analysis.model, mode: aiMode("interview_analysis") } },
  };
}

/** Save one provider's key (or Ollama URL) without changing the active provider. Auto-enables routing for a 2nd key. */
export function saveVaultKey(provider: RouteProvider, value: string): { autoEnabled: boolean } {
  if (provider === "ollama") writeEnvLocal({ OLLAMA_BASE_URL: value.trim().replace(/\/+$/, "") });
  else writeEnvLocal({ [KEY_ENV[provider]]: value.trim() });
  const autoEnabled = !env().AI_ROUTE_TASKS && keyCount() > 1;
  if (autoEnabled) writeEnvLocal({ AI_ROUTE_TASKS: "1" });
  return { autoEnabled };
}

export function saveRouting(r: {
  enabled: boolean;
  cv?: { provider: string; model: string };
  analysis?: { provider: string; model: string };
  audio?: { engine: string; model: string };
}) {
  const patch: Partial<Record<EnvKey, string>> = { AI_ROUTE_TASKS: r.enabled ? "1" : "0" };
  if (r.cv && isProvider(r.cv.provider)) Object.assign(patch, { AI_PROVIDER: r.cv.provider, AI_MODEL: r.cv.model.trim() });
  if (r.analysis && isProvider(r.analysis.provider)) Object.assign(patch, { TASK_ANALYSIS_PROVIDER: r.analysis.provider, TASK_ANALYSIS_MODEL: r.analysis.model.trim() });
  if (r.audio && AUDIO_ENGINES.includes(r.audio.engine as AudioEngine)) Object.assign(patch, { TASK_AUDIO_ENGINE: r.audio.engine, TASK_AUDIO_MODEL: r.audio.model.trim() });
  writeEnvLocal(patch);
}
