import { isProvider } from "@/lib/server/llm";
import { listModels } from "@/lib/server/models";

/**
 * POST {provider, key?, baseURL?}: the provider's live model list. The key travels in the body (never the URL);
 * without one, the saved key is used. Nothing is stored.
 */
export async function POST(req: Request) {
  const { provider, key, baseURL } = await req.json().catch(() => ({}));
  if (!isProvider(provider)) return Response.json({ ok: false, error: "Unknown AI provider." }, { status: 400 });
  if (baseURL && !/^https?:\/\/[^\s]+$/i.test(String(baseURL).trim())) return Response.json({ ok: false, error: "Base URL must start with http:// or https://" }, { status: 400 });
  try {
    const models = await listModels(provider, { key: typeof key === "string" ? key : undefined, baseURL: typeof baseURL === "string" ? baseURL : undefined });
    return Response.json({ ok: true, models });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message, models: [] }, { status: 502 });
  }
}
