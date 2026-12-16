import { audioStatus, deleteReview, listReviews, reviewContextTokens } from "@/lib/server/interviewReview";
import { aiMode, aiSettings } from "@/lib/server/llm";
import { readUserConfig } from "@/lib/server/userConfig";
import { readEnvLocal } from "@/lib/server/envLocal";
import { toLang } from "@/lib/languages";

/**
 * Interview Review for one company folder.
 * GET    ?folder=<name>          -> {audio: {route, model, onePass}, mode, provider, model, contextTokens, routed, lang, reviews}:
 *                                   the audio_transcription engine, the interview_analysis provider/model and whether it
 *                                   runs here ("auto") or through the copy-paste bridge ("manual"), the prompt size without
 *                                   the transcript (for the cost hint), saved history
 * DELETE ?folder=<name>&id=<id>  -> removes one saved review
 * POST   /transcribe, /analyze   -> see those routes
 */
export async function GET(req: Request) {
  const folder = new URL(req.url).searchParams.get("folder") ?? "";
  try {
    const cfg = readUserConfig() as { prep_language?: string };
    const analysis = aiSettings("interview_analysis");
    return Response.json({
      ok: true,
      audio: audioStatus(),
      mode: aiMode("interview_analysis"),
      provider: analysis.label,
      model: analysis.model,
      routed: (process.env.AI_ROUTE_TASKS ?? readEnvLocal().AI_ROUTE_TASKS) === "1",
      contextTokens: reviewContextTokens(folder),
      lang: toLang(cfg.prep_language),
      reviews: listReviews(folder),
    });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const p = new URL(req.url).searchParams;
  try {
    deleteReview(p.get("folder") ?? "", p.get("id") ?? "");
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}
