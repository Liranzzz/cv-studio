import { writeEnvLocal } from "@/lib/server/envLocal";
import { DEFAULT_MODELS, aiSettings, testAi, type Provider } from "@/lib/server/llm";

const isProvider = (p: unknown): p is Provider => p === "anthropic" || p === "openai";

/** Save provider / model / key to dashboard/.env.local. An empty key keeps the saved one. */
export async function PUT(req: Request) {
  const { provider, model, key } = await req.json().catch(() => ({}));
  if (!isProvider(provider)) return Response.json({ error: "provider must be anthropic or openai" }, { status: 400 });
  writeEnvLocal({
    AI_PROVIDER: provider,
    AI_MODEL: String(model || DEFAULT_MODELS[provider]).trim(),
    ...(typeof key === "string" && key.trim() ? { [provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"]: key.trim() } : {}),
  });
  const ai = aiSettings();
  return Response.json({ ok: true, provider: ai.provider, model: ai.model, hasKey: ai.hasKey });
}

/** "Test AI Connection": tries the entered (or saved) settings with one tiny request. */
export async function POST(req: Request) {
  const { provider, model, key } = await req.json().catch(() => ({}));
  try {
    return Response.json(await testAi({ provider: isProvider(provider) ? provider : undefined, model, key }));
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
