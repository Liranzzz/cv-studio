import { readEnvLocal, writeEnvLocal, type EnvKey } from "@/lib/server/envLocal";
import { keyCount } from "@/lib/server/aiRouting";
import { aiSettings, baseUrlEnvOf, defaultModel, isProvider, keyEnvOf, ollamaModels, testAi } from "@/lib/server/llm";

const validUrl = (u: unknown) => typeof u === "string" && /^https?:\/\/[^\s]+$/i.test(u.trim());

/** GET ?ollama=<base URL>: models already pulled into the local Ollama ("Refresh Local Models"). */
export async function GET(req: Request) {
  const baseURL = new URL(req.url).searchParams.get("ollama") || undefined;
  if (baseURL && !validUrl(baseURL)) return Response.json({ ok: false, error: "Ollama Server URL must start with http:// or https://" }, { status: 400 });
  try {
    return Response.json({ ok: true, models: await ollamaModels(baseURL) });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message, models: [] }, { status: 502 });
  }
}

/** Save provider / model / key / base URL to dashboard/.env.local. An empty key or base URL keeps the saved one. */
export async function PUT(req: Request) {
  const { provider, model, key, baseURL } = await req.json().catch(() => ({}));
  if (!isProvider(provider)) return Response.json({ error: "Unknown AI provider." }, { status: 400 });
  if (baseURL && !validUrl(baseURL)) return Response.json({ error: "Base URL must start with http:// or https://" }, { status: 400 });
  const chosenModel = String(model || defaultModel(provider)).trim();
  // The CLI uses its default model when none is set; manual mode has no model at all.
  if (!chosenModel && provider !== "claude_cli" && provider !== "manual") return Response.json({ error: "Enter a model name for this provider." }, { status: 400 });
  const patch: Partial<Record<EnvKey, string>> = { AI_PROVIDER: provider, AI_MODEL: chosenModel };
  const keyEnv = keyEnvOf(provider);
  const urlEnv = baseUrlEnvOf(provider);
  if (keyEnv && typeof key === "string" && key.trim()) patch[keyEnv] = key.trim();
  if (urlEnv && typeof baseURL === "string" && baseURL.trim()) patch[urlEnv] = baseURL.trim().replace(/\/+$/, "");
  writeEnvLocal(patch);
  // A second provider key turns "Route tasks separately" on (once; turning it off later is respected).
  if (!(process.env.AI_ROUTE_TASKS || readEnvLocal().AI_ROUTE_TASKS) && keyCount() > 1) writeEnvLocal({ AI_ROUTE_TASKS: "1" });
  const ai = aiSettings();
  return Response.json({ ok: true, provider: ai.provider, model: ai.model, hasKey: ai.hasKey });
}

/** "Test Connection": tries the entered (or saved) settings with one tiny request. */
export async function POST(req: Request) {
  const { provider, model, key, baseURL } = await req.json().catch(() => ({}));
  if (baseURL && !validUrl(baseURL)) return Response.json({ ok: false, error: "Base URL must start with http:// or https://" }, { status: 400 });
  try {
    return Response.json(await testAi({ provider: isProvider(provider) ? provider : undefined, model, key, baseURL }));
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
