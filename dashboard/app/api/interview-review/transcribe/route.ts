import { audioModel, audioRoute, geminiAudioReview, geminiOnePass, saveReview, transcribeOpenAI } from "@/lib/server/interviewReview";
import { safeFolder } from "@/lib/server/folders";
import { keepRecording } from "@/lib/server/recordings";
import { AUDIO_EXT, MAX_UPLOAD_MB, isSpeechLang } from "@/lib/interviewReview";
import { toLang } from "@/lib/languages";

/**
 * POST multipart {folder, file, lang, company?, speech?, kept?}: keeps the original audio permanently in
 * <folder>/recordings/ (skipped with kept=1: a desktop-recorder import is already there), then transcribes it with the
 * user's own key (task audio_transcription) and SAVES the result to <folder>/interview_reviews/ before answering, so closing the tab after
 * the upload loses nothing.
 *   route "gemini" -> review with the transcript (+ the report too in one-pass mode), status needs_speakers
 *   route "openai" -> review with the S1/S2 transcript, status needs_speakers
 *   route "local"  -> 409: the browser transcribes locally instead
 * The copy sent to the AI is held in memory for the call only.
 */
export const maxDuration = 600;

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, error: `Couldn't read the upload. Files over ${MAX_UPLOAD_MB} MB are not supported.` }, { status: 413 });
  }
  const folder = String(form.get("folder") ?? "");
  const file = form.get("file");
  const lang = toLang(form.get("lang"));
  const company = String(form.get("company") ?? "") || undefined;
  const speech = isSpeechLang(form.get("speech")) ? String(form.get("speech")) : "auto";
  try {
    safeFolder(folder);
    if (!(file instanceof File) || !file.size) return Response.json({ ok: false, error: "No audio file received." }, { status: 400 });
    if (!AUDIO_EXT.test(file.name)) return Response.json({ ok: false, error: "Unsupported file type. Use .m4a, .mp3, .wav or .webm." }, { status: 415 });
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return Response.json({ ok: false, error: `This file is larger than ${MAX_UPLOAD_MB} MB.` }, { status: 413 });
    if (form.get("kept") !== "1") await keepRecording(file, folder);
    const route = audioRoute();
    const base = { source: route, fileName: file.name, lang } as const;
    if (route === "gemini") {
      const r = await geminiAudioReview(folder, file, lang, { company, onePass: geminiOnePass(), speech });
      // Gemini's speaker labels are its guess: the who-is-who check still comes first.
      const review = r.report
        ? saveReview(folder, { ...base, source: "gemini", engine: `Gemini Direct Audio · ${r.model}`, model: r.model, via: "ai", status: "needs_speakers", report: r.report })
        : saveReview(folder, { ...base, source: "gemini", engine: `Gemini Direct Audio · ${r.model}`, status: "needs_speakers", segs: r.segs });
      return Response.json({ ok: true, route, review });
    }
    if (route === "openai") {
      const segs = await transcribeOpenAI(file, speech);
      const review = saveReview(folder, { ...base, source: "openai", engine: `OpenAI Transcribe · ${audioModel("openai")}`, status: "needs_speakers", segs });
      return Response.json({ ok: true, route, review });
    }
    return Response.json({ ok: false, route, error: "No Gemini or OpenAI key: transcribe locally in the browser." }, { status: 409 });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
