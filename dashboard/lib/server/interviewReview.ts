import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import OpenAI, { toFile } from "openai";
import { listCompanyFolders, safeFolder } from "./folders";
import { findJobForFolder } from "./jobText";
import { readEnvLocal } from "./envLocal";
import { aiMode, aiSettings, llmJson } from "./llm";
import { OPENAI_TRANSCRIBE_MODEL } from "../aiRouting";
import { MASTER_CV_PATH } from "./settings";
import { isLang, langName, languageRule, type Lang } from "../languages";
import {
  GEMINI_INLINE_MB,
  estimateTokens,
  OPENAI_MAX_MB,
  normalizeReport,
  normalizeTranscript,
  parseReplyJson,
  reportSchema,
  rolesKnown,
  toLines,
  transcriptText,
  type AudioRoute,
  type RawSeg,
  type ReviewRecord,
  type ReviewReport,
  type ReviewSource,
  type ReviewStatus,
} from "../interviewReview";

/**
 * Post-Interview Review (CV Studio → Interview Review). Audio is routed by the keys the user already has, so it never
 * costs the app anything: Gemini key → audio straight to Gemini (transcript + report in one pass); OpenAI key →
 * gpt-4o-transcribe-diarize, then text analysis with the configured provider; otherwise the browser transcribes locally
 * (Whisper via transformers.js) and only text reaches this server. Reviews are saved as
 * <company folder>/interview_reviews/<id>.json (transcript + report; the audio itself is never stored).
 */

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
const env = (): Record<string, string | undefined> => ({ ...process.env, ...readEnvLocal() });
const REVIEWS_DIR = "interview_reviews";
const ID_RE = /^\d{8}-\d{6}-[a-f0-9]{4}$/;

const routingOn = () => env().AI_ROUTE_TASKS === "1";

/**
 * Which transcription path audio takes (task audio_transcription).
 * "Route tasks separately" on + TASK_AUDIO_ENGINE set: that engine (falls back below when its key is missing).
 * Otherwise (and the original behavior): No-AI mode → local; Gemini key → Gemini; OpenAI key → OpenAI; else local.
 */
export function audioRoute(): AudioRoute {
  const e = env();
  const gemini = Boolean(e.GEMINI_API_KEY?.trim());
  const openai = Boolean(e.OPENAI_API_KEY?.trim());
  if (routingOn() && e.TASK_AUDIO_ENGINE) {
    if (e.TASK_AUDIO_ENGINE === "local") return "local";
    if (e.TASK_AUDIO_ENGINE === "gemini" && gemini) return "gemini";
    if (e.TASK_AUDIO_ENGINE === "openai" && openai) return "openai";
  } else if (aiSettings().provider === "manual") return "local";
  if (gemini) return "gemini";
  if (openai) return "openai";
  return "local";
}

/** The model the audio engine uses. */
export function audioModel(route: AudioRoute = audioRoute()): string {
  const e = env();
  const routed = routingOn() && e.TASK_AUDIO_ENGINE === route ? e.TASK_AUDIO_MODEL?.trim() : "";
  if (route === "gemini") return routed || geminiModel();
  if (route === "openai") return routed && /transcribe|whisper/.test(routed) ? routed : OPENAI_TRANSCRIBE_MODEL;
  return "local-whisper";
}

/**
 * Gemini one pass (transcript + report from the audio): the original single-model behavior, and in routed mode only
 * when interview_analysis also runs on Gemini. Otherwise Gemini only transcribes and the analysis provider writes the report.
 */
export const geminiOnePass = () => !routingOn() || (aiSettings("interview_analysis").provider === "gemini" && aiMode("interview_analysis") === "auto");

/** Re-analysis of a Gemini-sourced transcript stays on Gemini in single-model mode (as before). */
export const analysisViaGemini = (source: ReviewSource) => source === "gemini" && !routingOn();

export function audioStatus() {
  const route = audioRoute();
  return { route, model: audioModel(route), onePass: route === "gemini" && geminiOnePass() };
}

// ---------- context ----------
function latestCv(folder: string, dir: string): string {
  const files = listCompanyFolders().find((f) => f.name === folder)?.cvFiles ?? [];
  const latest = files.map((file) => ({ file, mtime: fs.statSync(path.join(dir, file)).mtimeMs })).sort((a, b) => b.mtime - a.mtime)[0];
  return latest ? read(path.join(dir, latest.file)) : "";
}

function reviewInputs(folder: string, companyOverride?: string) {
  const dir = safeFolder(folder);
  const job = findJobForFolder(folder);
  const masterCv = read(MASTER_CV_PATH);
  const cv = latestCv(folder, dir);
  if (!job?.jobText && !cv && !masterCv.trim()) throw new Error("No job description or CV on file for this company. Add the JD with Edit JD 📄 first.");
  return {
    dir,
    company: companyOverride?.trim() || job?.company || folder.replace(/_/g, " "),
    title: job?.title ?? "the role",
    jobText: job?.jobText ?? "",
    cv,
    masterCv,
  };
}

type Inputs = ReturnType<typeof reviewInputs>;

const block = (tag: string, text: string) => (text.trim() ? `<${tag}>\n${text.trim()}\n</${tag}>\n\n` : "");

function contextBlocks(i: Inputs) {
  return `${block("job_description", i.jobText)}${block("cv_sent_to_this_company", i.cv)}${block("master_cv_full_achievement_inventory", i.masterCv)}`;
}

function taskRules(lang: Lang, withTranscript: boolean, transcriptIsAudio = false) {
  const transcriptRule = transcriptIsAudio
    ? `- transcript: the full conversation in order as [{speaker, text}], verbatim in the language spoken (do not translate or summarize). Separate the two speakers by voice; the candidate is the person whose background matches the CV, the interviewer asks most of the questions. Merge consecutive sentences of one speaker into one entry.`
    : withTranscript
      ? `- transcript: the same conversation in order as [{speaker, text}] with each speaker labeled "interviewer" or "candidate". Lines tagged [S1]/[S2] come from two separated speakers (keep each label's lines together under one role); lines tagged [?] have no speaker info, so infer it from content (questions vs. answers matching the CV). Keep the wording verbatim in the language spoken; only merge consecutive lines of one speaker.`
      : "";
  return `Return one JSON object with these fields:
${transcriptRule}
- strengths: 3 to 6 things the candidate did well. evidence = a short quote or the specific moment.
- missed_opportunities: 3 to 6 achievements, metrics or experiences from the CV / master CV that match what the job description asks for but were NOT mentioned, or were mentioned too vaguely. source = "cv" or "jd" (where the gap comes from). how_to_use = exactly when and how to bring it up next time.
- communication_feedback: 3 to 6 observations on delivery: answer structure (STAR), length and focus, clarity, confidence, filler, listening, the questions the candidate asked. tip = one concrete change.
- next_interview_questions: exactly 3 questions the candidate is likely to face in the next round, based on what came up and what the JD needs. prep = how to answer using real facts from the CV.

Grounding: use only facts that appear in the CV, master CV or transcript. Never invent achievements, numbers, companies or dates. Be specific and direct; no generic advice.
${languageRule(lang) || `OUTPUT LANGUAGE: English.`}
${lang === "en" ? "" : `The transcript stays in its original spoken language; every other field is written in ${langName(lang)}.`}`;
}

/** Tokens of everything the analysis prompt sends besides the transcript (JD, CVs, instructions). For the cost hint. */
export function reviewContextTokens(folder: string): number {
  try {
    return estimateTokens(reviewPrompt(folder, [{ speaker: "interviewer", text: "" }], "en"));
  } catch {
    return 0;
  }
}

/** The analysis prompt (provider mode and the No-AI copy-paste bridge use the same text). */
export function reviewPrompt(folder: string, segs: RawSeg[], lang: Lang, opts: { company?: string; external?: boolean } = {}) {
  const i = reviewInputs(folder, opts.company);
  const withTranscript = !rolesKnown(segs);
  return `You are an expert interview coach. The candidate just finished an interview for "${i.title}" at ${i.company} and wants an honest, specific debrief.

${contextBlocks(i)}<interview_transcript>
${transcriptText(segs)}
</interview_transcript>
${withTranscript ? "" : "\nSpeaker labels were verified by the candidate: [interviewer] and [candidate] are correct.\n"}
${taskRules(lang, withTranscript)}
${opts.external ? "\nReply with ONLY the JSON object (no prose, no code fences)." : ""}`.trim();
}

// ---------- analysis ----------
/** Analyze a transcript with the configured provider, or with Gemini when the audio went to Gemini. */
export async function analyzeTranscript(folder: string, segs: RawSeg[], lang: Lang, opts: { company?: string; viaGemini?: boolean } = {}): Promise<{ report: ReviewReport; model: string }> {
  const prompt = reviewPrompt(folder, segs, lang, { company: opts.company });
  const schema = reportSchema(!rolesKnown(segs));
  const fallback = rolesKnown(segs) ? toLines(segs) : [];
  if (opts.viaGemini) {
    const model = geminiModel();
    const data = await geminiGenerate(model, [{ text: `${prompt}\n\nJSON schema of the reply:\n${JSON.stringify(schema)}` }]);
    return { report: normalizeReport(data, fallback), model };
  }
  const data = await llmJson<unknown>({ prompt, schema, maxTokens: 32000, effort: "medium", task: "interview_analysis" });
  return { report: normalizeReport(data, fallback), model: aiSettings("interview_analysis").model };
}

/** No-AI bridge: parse what the user pasted back from ChatGPT / Claude / Gemini. */
export function reportFromReply(reply: string, segs: RawSeg[]): ReviewReport {
  return normalizeReport(parseReplyJson(reply), rolesKnown(segs) ? toLines(segs) : []);
}

// ---------- OpenAI transcription ----------
export async function transcribeOpenAI(file: File, language?: string): Promise<RawSeg[]> {
  const key = env().OPENAI_API_KEY?.trim();
  if (!key) throw new Error("No OpenAI key saved. Add one in Settings → AI Engine.");
  if (file.size > OPENAI_MAX_MB * 1024 * 1024) throw new Error(`This file is ${(file.size / 1048576).toFixed(0)} MB; OpenAI accepts up to ${OPENAI_MAX_MB} MB. Use local transcription, or export the audio at a lower bitrate.`);
  const client = new OpenAI({ apiKey: key, timeout: 10 * 60_000, maxRetries: 1 });
  try {
    const res = (await client.audio.transcriptions.create({
      file: await toFile(Buffer.from(await file.arrayBuffer()), file.name || "interview.m4a", { type: file.type || undefined }),
      model: audioModel("openai"),
      // Only the diarize model separates speakers; other transcribe models return plain text (speakers inferred later).
      response_format: audioModel("openai").includes("diarize") ? "diarized_json" : "json",
      chunking_strategy: "auto",
      ...(language && language !== "auto" ? { language } : {}),
    } as Parameters<typeof client.audio.transcriptions.create>[0])) as unknown as { segments?: { speaker?: string; text?: string; start?: number }[]; text?: string };
    const letters = new Map<string, string>();
    const segs = (res.segments ?? [])
      .map((s) => {
        const k = s.speaker ?? "A";
        if (!letters.has(k)) letters.set(k, `S${letters.size + 1}`);
        return { speaker: letters.get(k)!, text: (s.text ?? "").trim(), start: s.start };
      })
      .filter((s) => s.text);
    // Only two roles exist; a third detected voice is folded into speaker 2.
    for (const s of segs) if (s.speaker !== "S1" && s.speaker !== "S2") s.speaker = "S2";
    if (!segs.length && res.text?.trim()) return [{ text: res.text.trim() }];
    if (!segs.length) throw new Error("OpenAI returned an empty transcript. Is there speech in this recording?");
    return segs;
  } catch (e) {
    if (e instanceof OpenAI.AuthenticationError) throw new Error("OpenAI rejected the saved API key. Check it in Settings → AI Engine.");
    if (e instanceof OpenAI.RateLimitError) throw new Error("OpenAI says the key is out of quota or rate-limited. Check your OpenAI billing, or use local transcription.");
    if (e instanceof OpenAI.APIError && e.status === 413) throw new Error(`The file is too large for OpenAI (max ${OPENAI_MAX_MB} MB).`);
    throw e instanceof OpenAI.APIError ? new Error(`OpenAI transcription failed: ${e.message}`) : e;
  }
}

// ---------- Gemini (audio + analysis in one pass) ----------
const GEMINI = "https://generativelanguage.googleapis.com";
const geminiKey = () => {
  const k = env().GEMINI_API_KEY?.trim();
  if (!k) throw new Error("No Gemini key saved. Add one in Settings → AI Engine.");
  return k;
};
/** The configured Gemini model when Gemini is the active provider, else Flash (fast, cheap, hears audio well). */
export function geminiModel() {
  const ai = aiSettings();
  return ai.provider === "gemini" && ai.model ? ai.model : "gemini-2.5-flash";
}

function geminiError(status: number, body: string): Error {
  if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(body) || status === 401 || status === 403) return new Error("Gemini rejected the saved API key. Check it in Settings → AI Engine.");
  if (status === 413) return new Error("The audio file is too large for Gemini.");
  if (status === 429) return new Error("Gemini says the key is out of quota or rate-limited. Wait a minute, or use local transcription.");
  const msg = (() => {
    try {
      return (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? "";
    } catch {
      return "";
    }
  })();
  return new Error(`Gemini answered ${status}${msg ? `: ${msg.slice(0, 200)}` : "."}`);
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } } | { file_data: { mime_type: string; file_uri: string } };

async function geminiGenerate(model: string, parts: Part[]): Promise<unknown> {
  const res = await fetch(`${GEMINI}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 65536 } }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const body = await res.text();
  if (!res.ok) throw geminiError(res.status, body);
  const data = JSON.parse(body) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
  if (data.promptFeedback?.blockReason) throw new Error(`Gemini blocked this request (${data.promptFeedback.blockReason}).`);
  const c = data.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  if (c?.finishReason === "MAX_TOKENS") throw new Error("Gemini's reply was cut off (the recording may be very long). Try local transcription, or a shorter clip.");
  return parseReplyJson(text);
}

const MIME: Record<string, string> = { m4a: "audio/mp4", mp4: "audio/mp4", mp3: "audio/mp3", wav: "audio/wav", webm: "audio/webm", ogg: "audio/ogg", aac: "audio/aac", flac: "audio/flac" };
const mimeOf = (f: File) => MIME[(f.name.split(".").pop() ?? "").toLowerCase()] ?? (f.type || "audio/mp4");

/** Files API (resumable upload) for audio above the inline limit. Returns the file's uri + name (for deletion). */
async function geminiUpload(file: File, mime: string): Promise<{ uri: string; name: string }> {
  const key = geminiKey();
  const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": key,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(file.size),
      "X-Goog-Upload-Header-Content-Type": mime,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "interview-audio" } }),
  });
  if (!start.ok) throw geminiError(start.status, await start.text());
  const url = start.headers.get("x-goog-upload-url");
  if (!url) throw new Error("Gemini didn't return an upload URL.");
  const up = await fetch(url, { method: "POST", headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body: Buffer.from(await file.arrayBuffer()) });
  const upBody = await up.text();
  if (!up.ok) throw geminiError(up.status, upBody);
  let f = (JSON.parse(upBody) as { file: { uri: string; name: string; state?: string } }).file;
  for (let i = 0; f.state === "PROCESSING" && i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = await fetch(`${GEMINI}/v1beta/${f.name}`, { headers: { "x-goog-api-key": key } });
    if (s.ok) f = (await s.json()) as typeof f;
  }
  if (f.state && f.state !== "ACTIVE") throw new Error(`Gemini couldn't process the audio (state: ${f.state}).`);
  return { uri: f.uri, name: f.name };
}

/**
 * Audio → speaker-labeled transcript, plus the report in the same call when onePass. The uploaded file (if any) is
 * deleted afterwards.
 */
export async function geminiAudioReview(
  folder: string,
  file: File,
  lang: Lang,
  opts: { company?: string; onePass: boolean; speech?: string },
): Promise<{ segs: RawSeg[]; report?: ReviewReport; model: string }> {
  const i = reviewInputs(folder, opts.company);
  const mime = mimeOf(file);
  const model = audioModel("gemini");
  const spoken = opts.speech && opts.speech !== "auto" && isLang(opts.speech) ? `\nThe interview is spoken in ${langName(opts.speech)}: transcribe it in that language (never translate).` : "";
  const transcriptSchema = { type: "object", properties: { transcript: (reportSchema(true).properties as Record<string, unknown>).transcript }, required: ["transcript"] };
  const prompt = opts.onePass
    ? `You are an expert interview coach. The attached audio is a recording of an interview the candidate just had for "${i.title}" at ${i.company}. Transcribe it and give an honest, specific debrief.${spoken}

${contextBlocks(i)}${taskRules(lang, true, true)}

JSON schema of the reply:
${JSON.stringify(reportSchema(true))}`
    : `Transcribe the attached interview recording for "${i.title}" at ${i.company}.${spoken}
Return {"transcript": [{speaker, text}]}: the full conversation in order, verbatim in the language spoken (do not translate or summarize). Separate the two speakers by voice and label each turn "interviewer" or "candidate"; the candidate is the person whose background matches this CV, the interviewer asks most of the questions. Merge consecutive sentences of one speaker into one entry.

${block("cv_sent_to_this_company", i.cv || i.masterCv.slice(0, 6000))}JSON schema of the reply:
${JSON.stringify(transcriptSchema)}`;
  let uploaded: { uri: string; name: string } | null = null;
  try {
    let audio: Part;
    if (file.size <= GEMINI_INLINE_MB * 1024 * 1024) {
      audio = { inline_data: { mime_type: mime, data: Buffer.from(await file.arrayBuffer()).toString("base64") } };
    } else {
      uploaded = await geminiUpload(file, mime);
      audio = { file_data: { mime_type: mime, file_uri: uploaded.uri } };
    }
    const data = await geminiGenerate(model, [{ text: prompt }, audio]);
    if (!opts.onePass) {
      const lines = normalizeTranscript((data as { transcript?: unknown })?.transcript);
      if (!lines.length) throw new Error("Gemini returned no transcript. Is there speech in this recording?");
      return { segs: lines, model };
    }
    const report = normalizeReport(data);
    if (!report.transcript.length) throw new Error("Gemini returned no transcript. Is there speech in this recording?");
    return { segs: report.transcript.map((l) => ({ speaker: l.speaker, text: l.text })), report, model };
  } finally {
    if (uploaded) fetch(`${GEMINI}/v1beta/${uploaded.name}`, { method: "DELETE", headers: { "x-goog-api-key": geminiKey() } }).catch(() => {});
  }
}

// ---------- history ----------
const reviewsDir = (folder: string) => path.join(safeFolder(folder), REVIEWS_DIR);

export function listReviews(folder: string): ReviewRecord[] {
  const dir = reviewsDir(folder);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => ID_RE.test(f.replace(/\.json$/, "")))
    .flatMap((f) => {
      try {
        return [JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as ReviewRecord];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const newId = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(2).toString("hex")}`;
};

export type ReviewPatch = {
  id?: string;
  source: ReviewSource;
  fileName?: string;
  lang: Lang;
  model?: string;
  engine?: string;
  via?: "ai" | "manual";
  status: ReviewStatus;
  segs?: RawSeg[];
  report?: ReviewReport;
};

/**
 * Create, or update when `id` is an existing review (speaker check, analysis, re-analysis). A report clears the stored
 * raw transcript (the report carries the labeled transcript); fields not in the patch are kept.
 */
export function saveReview(folder: string, r: ReviewPatch): ReviewRecord {
  const dir = reviewsDir(folder);
  fs.mkdirSync(dir, { recursive: true });
  const id = r.id && ID_RE.test(r.id) && fs.existsSync(path.join(dir, `${r.id}.json`)) ? r.id : newId();
  const file = path.join(dir, `${id}.json`);
  const prev = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as ReviewRecord) : null;
  const now = new Date().toISOString();
  const report = r.report ?? prev?.report;
  const segs = r.report ? undefined : (r.segs ?? prev?.segs);
  const rec: ReviewRecord = {
    id,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    source: r.source,
    ...((r.fileName ?? prev?.fileName) ? { fileName: path.basename((r.fileName ?? prev?.fileName)!).slice(0, 120) } : {}),
    lang: r.lang,
    ...((r.model ?? prev?.model) ? { model: r.model ?? prev?.model } : {}),
    ...((r.engine ?? prev?.engine) ? { engine: (r.engine ?? prev?.engine)!.slice(0, 160) } : {}),
    ...((r.via ?? prev?.via) ? { via: r.via ?? prev?.via } : {}),
    status: r.status,
    ...(segs?.length ? { segs } : {}),
    ...(report ? { report } : {}),
  };
  fs.writeFileSync(file, `${JSON.stringify(rec, null, 2)}\n`);
  return rec;
}

export function getReview(folder: string, id: string): ReviewRecord | null {
  if (!ID_RE.test(id)) return null;
  const file = path.join(reviewsDir(folder), `${id}.json`);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as ReviewRecord) : null;
}

/** Status after a transcript arrives: verified roles need only the report; separated/unknown speakers need the check. */
export const transcriptStatus = (segs: RawSeg[]): ReviewStatus => (rolesKnown(segs) ? "needs_report" : "needs_speakers");

export function deleteReview(folder: string, id: string) {
  if (!ID_RE.test(id)) throw new Error("Invalid review id.");
  const file = path.join(reviewsDir(folder), `${id}.json`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

