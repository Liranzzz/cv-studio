import { connectedProviders, routingSettings, saveRouting } from "@/lib/server/aiRouting";
import { audioStatus } from "@/lib/server/interviewReview";

/**
 * Task routing (Settings → AI Engine → Route tasks separately).
 * GET -> {connected, masked, ollamaBaseUrl, enabled, explicit, saved, effective}
 * PUT {enabled, cv?, analysis?, audio?} -> saves to .env.local (cv = AI_PROVIDER / AI_MODEL)
 */
export async function GET() {
  return Response.json({ ok: true, ...(await connectedProviders()), ...routingSettings(), audio: audioStatus() });
}

export async function PUT(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b.enabled !== "boolean") return Response.json({ ok: false, error: "Invalid routing settings." }, { status: 400 });
  saveRouting(b);
  return Response.json({ ok: true, ...routingSettings(), audio: audioStatus() });
}
