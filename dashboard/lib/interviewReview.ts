/**
 * Post-Interview Review: shared types, the report schema and lenient parsers. Client-safe (no Node imports), so the
 * browser (pasted transcripts, No-AI replies) and the server (AI replies) normalize everything the same way.
 */
export type Speaker = "interviewer" | "candidate";

/** Raw transcript segment. speaker: "interviewer" | "candidate" (verified), "S1" | "S2" (separated, unnamed) or undefined (unknown). */
export type RawSeg = { speaker?: string; text: string; start?: number };
export type Line = { speaker: Speaker; text: string };

export type Strength = { point: string; evidence: string };
export type Missed = { item: string; source: string; how_to_use: string };
export type CommFeedback = { observation: string; tip: string };
export type NextQuestion = { question: string; why: string; prep: string };

export type ReviewReport = {
  transcript: Line[];
  strengths: Strength[];
  missed_opportunities: Missed[];
  communication_feedback: CommFeedback[];
  next_interview_questions: NextQuestion[];
};

/** How the transcript was produced. */
export type ReviewSource = "gemini" | "openai" | "local" | "paste";

/**
 * Saved review lifecycle. Every transcript is saved the moment it exists, so nothing is lost if the tab closes:
 *   needs_speakers  transcript (or AI-labeled report) waiting for the who-is-who check
 *   needs_report    speakers verified, report not generated yet (No-AI bridge pending, or the analysis failed / was cut off)
 *   complete        report ready (records saved before statuses existed have no status and are complete)
 */
export type ReviewStatus = "needs_speakers" | "needs_report" | "complete";

export type ReviewRecord = {
  id: string;
  createdAt: string;
  updatedAt: string;
  source: ReviewSource;
  fileName?: string;
  lang: string;
  model?: string;
  /** "ai" = generated here; "manual" = pasted back from an external AI chat. */
  via?: "ai" | "manual";
  status?: ReviewStatus;
  /** The transcript while there is no report yet (S1/S2, roles or unknown speakers). */
  segs?: RawSeg[];
  /** Transcription engine details (e.g. "Local Whisper · ivrit-ai/whisper-large-v3-turbo-onnx · WebGPU"). */
  engine?: string;
  report?: ReviewReport;
};

export const reviewStatus = (r: ReviewRecord): ReviewStatus => r.status ?? (r.report ? "complete" : "needs_report");

/** Spoken-language options for transcription (ISO codes; Whisper accepts them as-is). */
export const SPEECH_LANGS = [
  { code: "auto", label: "Detect language", flag: "🌐" },
  { code: "he", label: "עברית / Hebrew", flag: "🇮🇱" },
  { code: "en", label: "English", flag: "🇺🇸" },
  { code: "de", label: "Deutsch / German", flag: "🇩🇪" },
  { code: "fr", label: "Français / French", flag: "🇫🇷" },
  { code: "es", label: "Español / Spanish", flag: "🇪🇸" },
  { code: "nl", label: "Nederlands / Dutch", flag: "🇳🇱" },
  { code: "pt", label: "Português / Portuguese", flag: "🇵🇹" },
] as const;
export type SpeechLang = (typeof SPEECH_LANGS)[number]["code"];
export const isSpeechLang = (v: unknown): v is SpeechLang => SPEECH_LANGS.some((l) => l.code === v);

/** Where audio goes, decided on the server from the saved keys (see /api/interview-review GET). */
export type AudioRoute = "gemini" | "openai" | "local";

export const AUDIO_EXT = /\.(m4a|mp3|wav|webm|ogg|mp4|aac|flac)$/i;
export const MAX_UPLOAD_MB = 200; // anything larger is almost certainly a video; the UI rejects it before reading
export const OPENAI_MAX_MB = 25; // OpenAI's transcription upload limit
export const GEMINI_INLINE_MB = 18; // Gemini inline audio limit (20 MB request); larger files use the Files API

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);

/** Accepts the object shape, or a plain string (put into the first field). */
function objList<T extends Record<string, string>>(v: unknown, keys: (keyof T & string)[], aliases: Record<string, string> = {}): T[] {
  return arr(v)
    .map((x) => {
      const o = {} as Record<string, string>;
      for (const k of keys) o[k] = "";
      if (typeof x === "string") o[keys[0]] = x.trim();
      else if (x && typeof x === "object") {
        for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
          const key = aliases[k] ?? k;
          if (keys.includes(key)) o[key] = str(val);
        }
      }
      return o as T;
    })
    .filter((o) => Object.values(o).some(Boolean));
}

export function toSpeaker(v: unknown): Speaker | null {
  const s = str(v).toLowerCase();
  if (/^(interviewer|recruiter|hiring.?manager|מראיין|מראיינת)$/.test(s)) return "interviewer";
  if (/^(candidate|me|interviewee|אני|מועמד|מועמדת)$/.test(s)) return "candidate";
  return null;
}

/** A [{speaker, text}] list from an AI reply into role-labeled lines (unknown speaker labels count as the candidate). */
export function normalizeTranscript(v: unknown): Line[] {
  return arr(v)
    .map((l) => {
      const r = (l ?? {}) as Record<string, unknown>;
      return { speaker: toSpeaker(r.speaker) ?? "candidate", text: str(r.text) } as Line;
    })
    .filter((l) => l.text);
}

/** Normalize any AI / pasted reply into a ReviewReport. Throws a readable error when nothing usable is in it. */
export function normalizeReport(x: unknown, fallbackTranscript: Line[] = []): ReviewReport {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const transcript = normalizeTranscript(o.transcript);
  const report: ReviewReport = {
    transcript: transcript.length ? transcript : fallbackTranscript,
    strengths: objList<Strength>(o.strengths, ["point", "evidence"], { title: "point", detail: "evidence" }),
    missed_opportunities: objList<Missed>(o.missed_opportunities, ["item", "source", "how_to_use"], { achievement: "item", how: "how_to_use", tip: "how_to_use" }),
    communication_feedback: objList<CommFeedback>(o.communication_feedback, ["observation", "tip"], { feedback: "observation", suggestion: "tip" }),
    next_interview_questions: objList<NextQuestion>(o.next_interview_questions, ["question", "why", "prep"], { answer_hint: "prep", how_to_answer: "prep" }).slice(0, 3),
  };
  if (!report.strengths.length && !report.missed_opportunities.length && !report.communication_feedback.length && !report.next_interview_questions.length) {
    throw new Error("The reply has no report sections (strengths, missed_opportunities, communication_feedback, next_interview_questions). Paste the AI's complete JSON reply.");
  }
  return report;
}

/** The outermost JSON object in a reply (tolerates ```json fences and a sentence around it). */
export function parseReplyJson(reply: string): unknown {
  const t = reply.trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("No JSON object found in the reply. Paste the AI's full reply, including the { } braces.");
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    throw new Error("The reply's JSON is incomplete or invalid. Ask the AI to return only the JSON object, then paste it again.");
  }
}

/**
 * A pasted transcript into segments. Recognizes "Interviewer: …", "Me: …", "Speaker 1: …", "A: …", "[00:12] Name: …";
 * other names become S1/S2… in order of appearance. Lines without a label continue the previous speaker; with no labels
 * at all each paragraph is one segment with an unknown speaker.
 */
export function parseTranscriptText(text: string): RawSeg[] {
  const segs: RawSeg[] = [];
  const names = new Map<string, string>();
  const label = /^\s*(?:\[?\(?\d{1,2}:\d{2}(?::\d{2})?\]?\)?\s*[-–]?\s*)?([^:：\n]{1,30})[:：]\s*(.*)$/;
  let labeled = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(label);
    const who = m && m[1].trim().split(/\s+/).length <= 3 ? m[1].trim() : null;
    if (who && m) {
      labeled++;
      const known = toSpeaker(who);
      const numbered = who.match(/^(?:speaker|דובר)?\s*([1-9]|[a-d])$/i);
      let sp: string = known ?? (numbered ? `S${/\d/.test(numbered[1]) ? numbered[1] : numbered[1].toLowerCase().charCodeAt(0) - 96}` : "");
      if (!sp) {
        const key = who.toLowerCase();
        if (!names.has(key)) names.set(key, `S${names.size + 1}`);
        sp = names.get(key)!;
      }
      segs.push({ speaker: sp, text: m[2].trim() });
    } else if (segs.length && labeled) {
      segs[segs.length - 1].text += ` ${line}`;
    } else {
      segs.push({ text: line });
    }
  }
  return segs.filter((s) => s.text);
}

/** Speakers are known (verified roles) when every segment is interviewer/candidate. */
export const rolesKnown = (segs: RawSeg[]) => segs.length > 0 && segs.every((s) => s.speaker === "interviewer" || s.speaker === "candidate");

/** Two separated-but-unnamed speakers (S1/S2 from diarization, stereo channels or pasted names). */
export const speakersSeparated = (segs: RawSeg[]) => segs.length > 0 && segs.every((s) => Boolean(s.speaker));

/** Map S1/S2 (and any already-named roles) to roles. swap=false: S1 = interviewer. */
export function assignRoles(segs: RawSeg[], swap: boolean): RawSeg[] {
  return segs.map((s) => {
    const role = toSpeaker(s.speaker) ?? (s.speaker && /^S\d+$/.test(s.speaker) ? (s.speaker === "S1" ? "interviewer" : "candidate") : undefined);
    if (!role) return s;
    const flipped = swap ? (role === "interviewer" ? "candidate" : "interviewer") : role;
    return { ...s, speaker: flipped };
  });
}

/** Guess which separated speaker is the interviewer: the one who asks more questions. Returns true when S2 looks like the interviewer. */
export function guessSwap(segs: RawSeg[]): boolean {
  const q = (sp: string) => segs.filter((s) => s.speaker === sp).reduce((n, s) => n + (s.text.match(/\?/g)?.length ?? 0), 0);
  return q("S2") > q("S1");
}

/** Merge consecutive segments of the same speaker (keeps reports and previews readable). */
export function mergeRuns<T extends { speaker?: string; text: string }>(segs: T[]): T[] {
  const out: T[] = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && last.speaker === s.speaker && s.speaker !== undefined) last.text = `${last.text} ${s.text}`.trim();
    else out.push({ ...s });
  }
  return out;
}

export const toLines = (segs: RawSeg[]): Line[] =>
  mergeRuns(segs).flatMap((s) => (s.speaker === "interviewer" || s.speaker === "candidate" ? [{ speaker: s.speaker, text: s.text }] : []));

const ITEM = (props: Record<string, string>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(props),
  properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: "string", description: d }])),
});

/** Report JSON schema (structured outputs). withTranscript: also return the role-labeled transcript. */
export function reportSchema(withTranscript: boolean): Record<string, unknown> {
  const sections = {
    strengths: { type: "array", items: ITEM({ point: "what went well", evidence: "short quote or moment from the transcript" }) },
    missed_opportunities: {
      type: "array",
      items: ITEM({ item: "CV achievement or JD requirement that was not mentioned or was undersold", source: "cv | jd", how_to_use: "when and how to bring it up next time" }),
    },
    communication_feedback: { type: "array", items: ITEM({ observation: "what was observed", tip: "concrete improvement" }) },
    next_interview_questions: { type: "array", items: ITEM({ question: "likely next-round question", why: "why they will ask it", prep: "how to answer, using real CV facts" }) },
  };
  const transcript = {
    type: "array",
    items: { type: "object", additionalProperties: false, required: ["speaker", "text"], properties: { speaker: { type: "string", enum: ["interviewer", "candidate"] }, text: { type: "string" } } },
  };
  const properties = withTranscript ? { transcript, ...sections } : sections;
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

/** Transcript as prompt text: "[interviewer] …", "[S1] …" or "[?] …". */
export const transcriptText = (segs: RawSeg[]) => mergeRuns(segs).map((s) => `[${s.speaker ?? "?"}] ${s.text}`).join("\n");

/**
 * Rough token count for the cost hint: ~4 characters per token for Latin text, ~2 for Hebrew (tokenizers split it
 * finer). Good to ±25%, which is enough to tell a 5K review from a 40K one.
 */
export function estimateTokens(text: string): number {
  const hebrew = (text.match(/[\u0590-\u05FF]/g) ?? []).length;
  return Math.round((text.length - hebrew) / 4 + hebrew / 2);
}

/** Report output (+ the role-labeled transcript echoed back when the AI has to label speakers). */
export const REPORT_OUTPUT_TOKENS = 2500;
