import { VAULT_PROVIDERS, connectedProviders, saveVaultKey } from "@/lib/server/aiRouting";
import type { RouteProvider } from "@/lib/aiRouting";

/**
 * Multi-key vault (Settings → AI Engine → API keys). Saves or removes one provider's key (or the Ollama URL) in
 * dashboard/.env.local without changing which provider is active. Responses never include key values (masked only).
 * PUT    {provider, key}  -> {connected, masked, autoEnabled}  (autoEnabled: "Route tasks separately" switched on for a 2nd key)
 * DELETE ?provider=       -> {connected, masked}
 */
const valid = (p: unknown): p is RouteProvider => VAULT_PROVIDERS.includes(p as RouteProvider);

export async function PUT(req: Request) {
  const { provider, key } = await req.json().catch(() => ({}));
  if (!valid(provider)) return Response.json({ ok: false, error: "Unknown provider." }, { status: 400 });
  const value = typeof key === "string" ? key.trim() : "";
  if (!value) return Response.json({ ok: false, error: provider === "ollama" ? "Enter the Ollama server URL." : "Paste the API key first." }, { status: 400 });
  if (provider === "ollama" && !/^https?:\/\/[^\s]+$/i.test(value)) return Response.json({ ok: false, error: "Ollama Server URL must start with http:// or https://" }, { status: 400 });
  if (provider !== "ollama" && /\s/.test(value)) return Response.json({ ok: false, error: "API keys can't contain spaces." }, { status: 400 });
  const { autoEnabled } = saveVaultKey(provider, value);
  return Response.json({ ok: true, autoEnabled, ...(await connectedProviders()) });
}

export async function DELETE(req: Request) {
  const provider = new URL(req.url).searchParams.get("provider");
  if (!valid(provider) || provider === "ollama") return Response.json({ ok: false, error: "Unknown provider." }, { status: 400 });
  saveVaultKey(provider, "");
  return Response.json({ ok: true, ...(await connectedProviders()) });
}
