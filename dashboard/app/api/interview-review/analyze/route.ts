import { analysisViaGemini, analyzeTranscript, getReview, reportFromReply, reviewPrompt, saveReview, transcriptStatus } from "@/lib/server/interviewReview";
import { safeFolder } from "@/lib/server/folders";
import { aiMode } from "@/lib/server/llm";
import { track } from "@/lib/server/telemetry";
import { rolesKnown, type RawSeg, type ReviewSource, type ReviewStatus } from "@/lib/interviewReview";
import { toLang } from "@/lib/languages";

/**
 * POST {folder, action, segs?, lang, source, fileName?, engine?, id?, company?, reply?, status?}
 *   action "transcript" -> {review}: save a transcript now (local Whisper result, pasted text, verified speaker roles)
 *   action "confirm"    -> {review}: the speaker labels of an analyzed review are right → complete (no AI call)
 *   action "ai"         -> {review}: analyze with the interview_analysis provider and save; runs to the end and saves
 *                          even if the browser disconnects meanwhile
 *   action "prompt"     -> {prompt}: the analysis prompt for ChatGPT / Claude / Gemini (No-AI bridge)
 *   action "reply"      -> {review}: parse the pasted reply into the report and save it (no AI call)
 * `id` updates an existing review.
 */
export const maxDuration = 600;
const SOURCES: ReviewSource[] = ["gemini", "openai", "local", "paste"];
const STATUSES: ReviewStatus[] = ["needs_speakers", "needs_report"];
const MAX_SEGS = 4000;

function cleanSegs(v: unknown): RawSeg[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, MAX_SEGS)
    .map((s) => ({ speaker: typeof s?.speaker === "string" ? s.speaker.slice(0, 20) : undefined, text: typeof s?.text === "string" ? s.text.slice(0, 5000).trim() : "" }))
    .filter((s) => s.text);
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const folder = String(b.folder ?? "");
  const segs = cleanSegs(b.segs);
  const lang = toLang(b.lang);
  const source = SOURCES.includes(b.source as ReviewSource) ? (b.source as ReviewSource) : "paste";
  const company = typeof b.company === "string" ? b.company : undefined;
  const id = typeof b.id === "string" ? b.id : undefined;
  const meta = { id, source, lang, fileName: typeof b.fileName === "string" ? b.fileName : undefined, engine: typeof b.engine === "string" ? b.engine : undefined };
  try {
    safeFolder(folder);
    if (b.action === "confirm") {
      const prev = id ? getReview(folder, id) : null;
      if (!prev?.report) return Response.json({ ok: false, error: "Review not found." }, { status: 404 });
      return Response.json({ ok: true, review: saveReview(folder, { id, source: prev.source, lang: toLang(prev.lang), status: "complete" }) });
    }
    if (!segs.length) return Response.json({ ok: false, error: "The transcript is empty." }, { status: 400 });
    switch (b.action) {
      case "transcript": {
        const status = STATUSES.includes(b.status as ReviewStatus) ? (b.status as ReviewStatus) : transcriptStatus(segs);
        return Response.json({ ok: true, review: saveReview(folder, { ...meta, status, segs }) });
      }
      case "prompt":
        return Response.json({ ok: true, prompt: reviewPrompt(folder, segs, lang, { company, external: true }) });
      case "reply": {
        if (typeof b.reply !== "string" || !b.reply.trim()) return Response.json({ ok: false, error: "Paste the AI's reply first." }, { status: 400 });
        const review = saveReview(folder, { ...meta, via: "manual", status: rolesKnown(segs) ? "complete" : "needs_speakers", report: reportFromReply(b.reply, segs) });
        track("interview_reviewed", { source, via: "manual", lang });
        return Response.json({ ok: true, review });
      }
      case "ai": {
        const viaGemini = analysisViaGemini(source);
        if (!viaGemini && aiMode("interview_analysis") === "manual") return Response.json({ ok: false, manual: true, error: "No AI provider connected: use Copy Prompt instead." }, { status: 409 });
        // Save the (verified) transcript first: if the analysis fails, the review stays as "Report pending".
        const saved = saveReview(folder, { ...meta, status: rolesKnown(segs) ? "needs_report" : transcriptStatus(segs), segs });
        const { report, model } = await analyzeTranscript(folder, segs, lang, { company, viaGemini });
        const review = saveReview(folder, { ...meta, id: saved.id, via: "ai", model, status: rolesKnown(segs) ? "complete" : "needs_speakers", report });
        track("interview_reviewed", { source, via: "ai", lang });
        return Response.json({ ok: true, review });
      }
      default:
        return Response.json({ ok: false, error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
