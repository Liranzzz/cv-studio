"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Check, ClipboardCopy, FileAudio, Mic, Trash2, Upload, X, Loader2 } from "lucide-react";
import { Button } from "./ui";
import { LangSelect } from "./LangSelect";
import { isRtl, langName, toLang, type Lang } from "@/lib/languages";
import { costTier } from "@/lib/aiKeys";
import {
  MAX_UPLOAD_MB,
  REPORT_OUTPUT_TOKENS,
  SPEECH_LANGS,
  estimateTokens,
  parseTranscriptText,
  reviewStatus,
  speakersSeparated,
  type RawSeg,
  type ReviewRecord,
  type ReviewReport,
  type ReviewSource,
} from "@/lib/interviewReview";
import { LOCAL_MODELS, rolesFor, shortModel, useReviewJobs, useReviewVisibility, type Info } from "./ReviewJobs";

/**
 * Desktop recorder (standalone app): records the microphone and the system audio as the two channels of one stereo
 * file, then POSTs it to /api/interview-review/import and opens the redirectUrl, so the recording lands here.
 * Local control API on 127.0.0.1:48921 (GET /health, POST /record); when it isn't running, a deep link launches it.
 */
const RECORDER = { base: "http://127.0.0.1:48921", deepLink: "cvstudio-recorder://start", pingMs: 400 };

/** Where to get the recorder: Windows installers from this repo's Releases, the macOS app from its own repo. */
const RECORDER_DOWNLOADS = {
  windows: { href: "https://github.com/Liranzzz/cv-studio/releases/latest", primary: "Download Recorder for Windows (.exe / .msi)", secondary: "Windows installer" },
  mac: { href: "https://github.com/Liranzzz/cv-studio-recorder/releases/latest", primary: "Get Recorder for macOS", secondary: "macOS version" },
};

/** Client-side only (the offline prompt renders after the health check, never on the server). */
const isWindows = () => /win/i.test(navigator.platform) || /windows/i.test(navigator.userAgent);

/**
 * The recorder runs on another port and doesn't need to send CORS headers: "no-cors" requests only tell us whether it
 * answered (a refused connection rejects), which is all the health check needs, and a text/plain POST reaches it.
 */
async function recorderOnline(): Promise<boolean> {
  try {
    await fetch(`${RECORDER.base}/health`, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(RECORDER.pingMs) });
    return true;
  } catch {
    return false;
  }
}

function RecorderPanel({ folder, company }: { folder: string; company: string }) {
  const [state, setState] = useState<"checking" | "online" | "offline" | "started" | "error">("checking");
  const check = () => {
    setState("checking");
    recorderOnline().then((ok) => setState(ok ? "online" : "offline"));
  };
  useEffect(check, []);
  const start = async () => {
    try {
      await fetch(`${RECORDER.base}/record`, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ company, jobId: folder, importUrl: `${window.location.origin}/api/interview-review/import` }),
      });
      setState("started");
    } catch {
      setState("error");
    }
  };
  const deepLink = `${RECORDER.deepLink}?${new URLSearchParams({ company, jobId: folder })}`;
  const onWindows = (state === "offline" || state === "error") && isWindows();
  const [primary, other] = onWindows ? [RECORDER_DOWNLOADS.windows, RECORDER_DOWNLOADS.mac] : [RECORDER_DOWNLOADS.mac, RECORDER_DOWNLOADS.windows];
  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600 ring-1 ring-slate-200">
      <p className="flex items-center gap-2 font-semibold text-slate-800">
        Desktop recorder
        <span
          className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ring-1 ${
            state === "online" || state === "started" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : state === "checking" ? "bg-slate-100 text-slate-500 ring-slate-200" : "bg-amber-50 text-amber-700 ring-amber-200"
          }`}
        >
          <span className={`size-1.5 rounded-full ${state === "online" || state === "started" ? "bg-emerald-500" : state === "checking" ? "bg-slate-400" : "bg-amber-500"}`} />
          {state === "checking" ? "Checking…" : state === "online" || state === "started" ? "Connected" : "Not running"}
        </span>
      </p>
      {state === "online" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={start} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700">
            <Mic className="size-3.5" /> Start Stereo Recording
          </button>
          <span>Records {company || "this interview"} as stereo: the call audio on one channel, your microphone on the other.</span>
        </div>
      )}
      {state === "started" && <p className="mt-2 text-emerald-700">Recording started in the desktop recorder. When you stop it, the recording opens here and is transcribed automatically.</p>}
      {(state === "offline" || state === "error") && (
        <>
          <p className="mt-1">
            {state === "error" ? "The recorder didn't accept the request. " : ""}The recorder captures the call (system audio) and your microphone as the two channels of one stereo file,
            so &ldquo;you&rdquo; and &ldquo;them&rdquo; separate perfectly. When you stop, the recording is sent here and transcribed. Always tell the interviewer you&apos;re recording.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <a href={primary.href} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700">
              {primary.primary} ↗
            </a>
            <a href={deepLink} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 hover:bg-indigo-50">
              Open the recorder ↗
            </a>
            <button type="button" onClick={check} className="text-xs font-medium text-slate-500 hover:text-slate-800">
              Check again
            </button>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Already installed? Use Open the recorder. Other platform:{" "}
            <a href={other.href} target="_blank" rel="noreferrer" className="font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline">
              {other.secondary}
            </a>
          </p>
        </>
      )}
    </div>
  );
}

const primary =
  "inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50";
const fmtDate = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const SOURCE_LABEL: Record<ReviewSource, string> = { gemini: "Gemini audio", openai: "OpenAI transcription", local: "Local transcription", paste: "Pasted transcript" };

/** Human label of the transcription engine for this folder's audio route. */
function engineLabel(info: Info, localModel: string, speech: string): string {
  if (info.audio?.route === "gemini") return `Gemini Direct Audio · ${info.audio.model}`;
  if (info.audio?.route === "openai") return `OpenAI Transcribe · ${info.audio.model}`;
  const model = localModel === "auto" ? (speech === "he" ? "ivrit-ai Whisper Turbo (WebGPU) or Whisper Small" : "Whisper Small") : shortModel(localModel);
  return `Local Browser Whisper · ${model} · free`;
}

/**
 * Interview Review for one company folder: the UI over the app-level job store (components/ReviewJobs.tsx), so work
 * continues when this view unmounts.
 */
export function InterviewReviewView({ folder, company, active = true }: { folder: string; company: string; active?: boolean }) {
  const s = useReviewJobs();
  const job = s.job(folder, company);
  const info = s.info[folder] ?? null;
  const [lang, setLang] = useState<Lang | null>(null);
  const [pasted, setPasted] = useState("");
  const [reply, setReply] = useState("");
  const [copied, setCopied] = useState(false);
  const [drag, setDrag] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useReviewVisibility(folder, active);

  useEffect(() => {
    s.loadInfo(folder);
    // Reload when the view becomes visible again (routing may have changed in Settings).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, active]);

  const reportLang = lang ?? info?.lang ?? "en";
  const speech = s.prefs.speech || reportLang;
  const { stage, progress, pending, review } = job;
  const error = localErr ?? job.error;
  const local = info?.audio?.route === "local";

  const onPaste = () => {
    setLocalErr(null);
    const segs = parseTranscriptText(pasted);
    if (segs.reduce((n, x) => n + x.text.length, 0) < 80) return setLocalErr("That transcript is too short to review. Paste the whole conversation.");
    s.startPaste(folder, company, segs, reportLang);
  };
  const onFile = (f: File) => {
    setLocalErr(null);
    s.startFile(folder, company, f, reportLang);
  };
  const remove = (id: string) => {
    if (confirm("Delete this interview review?")) s.remove(folder, id);
  };
  const manualBridge = info?.mode === "manual" && !(pending?.source === "gemini" && !info?.routed);

  const routeNote = !info
    ? ""
    : info.audio?.route === "gemini"
      ? info.audio.onePass
        ? `Audio goes straight to Gemini (${info.audio.model}) with your key: transcript and report in one pass.`
        : `Audio is transcribed by Gemini (${info.audio.model}), then analyzed by ${info.model || info.provider}.`
      : info.audio?.route === "openai"
        ? `Audio is transcribed by OpenAI (${info.audio.model}), then analyzed by ${info.mode === "manual" ? "your AI chat" : info.model || info.provider}.`
        : `Audio is transcribed on this computer (Whisper in the browser); nothing is uploaded.${info.mode === "manual" ? " You then copy one prompt into any AI chat." : ""}`;

  return (
    <div className="flex h-full justify-center overflow-y-auto p-6">
      <div className="w-full max-w-3xl space-y-4 pb-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-lg font-semibold text-slate-900">Post-interview review{company ? ` · ${company}` : ""}</p>
            <p className="mt-0.5 text-sm text-slate-500">What went well, what you missed from your CV, delivery tips and the next round&apos;s likely questions.</p>
          </div>
          <LangSelect value={reportLang} onChange={setLang} label="Review language" title={`Report language: ${langName(reportLang)} (the transcript stays as spoken)`} />
        </div>

        {error && (
          <div className="flex items-start justify-between gap-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 ring-1 ring-rose-200" role="alert">
            <span>{error}</span>
            <button
              onClick={() => {
                setLocalErr(null);
                s.dismissError(folder);
              }}
              aria-label="Dismiss"
              className="shrink-0 text-rose-500 hover:text-rose-700"
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        {job.notice && stage !== "report" && <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 ring-1 ring-sky-200">{job.notice}</p>}

        {stage === "input" && s.pendingImport && active && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-4 ring-1 ring-indigo-200">
            <div className="text-sm">
              <p className="font-semibold text-slate-900">🎙️ Recording from the desktop recorder</p>
              <p className="text-xs text-slate-600">
                {s.pendingImport.fileName}
                {s.pendingImport.company && s.pendingImport.company !== company ? ` · recorded for "${s.pendingImport.company}"` : ""}
              </p>
            </div>
            <button type="button" className={primary} onClick={() => s.claimImport(folder, company)}>
              Transcribe it for {company || "this job"}
            </button>
          </div>
        )}

        {stage === "input" && (
          <>
            <div className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  Interview language
                  <select
                    aria-label="Interview language"
                    value={speech}
                    onChange={(e) => s.setPrefs({ speech: e.target.value })}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-sm"
                  >
                    {SPEECH_LANGS.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {l.label}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-slate-500">The transcript is written in this language, never translated.</span>
              </div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f) onFile(f);
                }}
                onClick={() => fileRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileRef.current?.click()}
                aria-label="Drop an interview recording, or click to choose a file"
                className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
                  drag ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-slate-50 hover:border-indigo-300 hover:bg-indigo-50/40"
                }`}
              >
                <FileAudio className="size-8 text-indigo-500" />
                <p className="text-sm font-semibold text-slate-900">Drop the interview recording here</p>
                <p className="text-xs text-slate-500">.m4a · .mp3 · .wav · .webm, up to {MAX_UPLOAD_MB} MB. Stereo desktop recordings (you / them on separate channels) separate speakers best. The original is kept in this job&apos;s recordings/ folder.</p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".m4a,.mp3,.wav,.webm,.ogg,.mp4,.aac,.flac,audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) onFile(f);
                  }}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>{routeNote}</span>
                <Button size="sm" onClick={() => setRecorderOpen((o) => !o)} aria-expanded={recorderOpen}>
                  <Mic className="size-3.5" /> Record on Desktop
                </Button>
              </div>
              {local && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <label className="inline-flex items-center gap-1.5">
                    Local model
                    <select aria-label="Local model" value={s.prefs.localModel} onChange={(e) => s.setPrefs({ localModel: e.target.value })} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs">
                      {LOCAL_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="text-slate-500">
                    {s.prefs.localModel === "auto"
                      ? speech === "he"
                        ? "Hebrew: the ivrit.ai model on WebGPU (Whisper Small without a GPU)."
                        : "Whisper Small, multilingual."
                      : null}
                  </span>
                </div>
              )}
              {recorderOpen && <RecorderPanel folder={folder} company={company} />}
            </div>

            <div className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
              <p className="text-sm font-semibold text-slate-900">Or paste a transcript</p>
              <p className="mt-0.5 text-xs text-slate-500">From Zoom, Teams, Meet or Otter. Labels like &ldquo;Interviewer:&rdquo; / &ldquo;Me:&rdquo; or speaker names are recognized.</p>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                rows={6}
                aria-label="Interview transcript"
                placeholder={"Interviewer: Tell me about a product you launched.\nMe: At …"}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:bg-white"
                dir="auto"
              />
              <div className="mt-2 flex justify-end">
                <button type="button" className={primary} onClick={onPaste} disabled={!pasted.trim()}>
                  Review this transcript
                </button>
              </div>
              {pasted.trim() && info && <CostHint info={info} segs={parseTranscriptText(pasted)} source="paste" />}
            </div>

            <History reviews={info?.reviews ?? []} onOpen={(r) => s.open(folder, company, r)} onDelete={remove} />
          </>
        )}

        {stage === "working" && progress && (
          <div className="rounded-xl bg-white p-8 text-center ring-1 ring-slate-200" role="status" aria-live="polite">
            <Loader2 className="mx-auto size-8 animate-spin text-indigo-600" />
            <p className="mt-3 text-sm font-semibold text-slate-900">{progress.label}</p>
            <div className="mx-auto mt-3 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-slate-100">
              {progress.pct === undefined ? (
                <div className="h-full w-1/3 animate-pulse rounded-full bg-indigo-500" />
              ) : (
                <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${Math.round(progress.pct * 100)}%` }} />
              )}
            </div>
            {progress.pct !== undefined && <p className="mt-1 text-xs text-slate-500">{Math.round(progress.pct * 100)}%</p>}
            {progress.detail && <p className="mt-2 text-xs text-slate-500">{progress.detail}</p>}
            {(job.busy === "local" || job.busy === "upload") && (
              <Button size="sm" className="mt-3" onClick={() => s.cancel(folder)}>
                <X className="size-3.5" /> Cancel Transcription
              </Button>
            )}
            {job.busy === "local" && <p className="mt-2 text-[11px] text-slate-400">Keep this browser tab open until the transcript is ready. You can switch jobs or tabs inside CV Studio.</p>}
          </div>
        )}

        {stage === "speakers" && pending && (
          <div className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
            <p className="text-sm font-semibold text-slate-900">Quick check: who is who?</p>
            <p className="mt-0.5 text-xs text-slate-500">
              The opening of the conversation. If the labels are reversed, swap them before the report.
              {pending.engine ? ` · ${pending.engine}` : ""}
            </p>
            <div className="mt-3 space-y-2">
              {rolesFor(pending)
                .slice(0, 3)
                .map((l, i) => (
                  <div key={i} className={`rounded-lg px-3 py-2 text-sm ${l.speaker === "interviewer" ? "bg-slate-50 ring-1 ring-slate-200" : "bg-indigo-50 ring-1 ring-indigo-200"}`} dir="auto">
                    <span className={`mr-2 text-[11px] font-semibold uppercase ${l.speaker === "interviewer" ? "text-slate-500" : "text-indigo-700"}`}>
                      {l.speaker === "interviewer" ? "Interviewer" : "Me"}
                    </span>
                    {l.text.length > 260 ? `${l.text.slice(0, 260)}…` : l.text}
                  </div>
                ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => s.setSwap(folder, !pending.swap)}
                className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"
              >
                <ArrowLeftRight className="size-4" /> Swap: {pending.swap ? "Speaker 1 = Me · Speaker 2 = Interviewer" : "Speaker 1 = Interviewer · Speaker 2 = Me"}
              </button>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => s.reset(folder)}>
                  Start over
                </Button>
                <button type="button" className={primary} onClick={() => s.confirmSpeakers(folder, reportLang)}>
                  <Check className="size-4" /> {pending.report && !pending.swap ? "Looks right, show the report" : manualBridge ? "Continue" : "Looks right, analyze"}
                </button>
              </div>
            </div>
            {pending.report && pending.swap && <p className="mt-2 text-xs text-slate-500">Swapping re-runs the analysis with the corrected labels.</p>}
            {!(pending.report && !pending.swap) && info && <CostHint info={info} segs={rolesFor(pending).map((l) => ({ speaker: l.speaker, text: l.text }))} source={pending.source} engine={pending.engine} />}
          </div>
        )}

        {stage === "bridge" && (
          <div className="space-y-3 rounded-xl bg-white p-5 ring-1 ring-slate-200">
            <p className="text-sm font-semibold text-slate-900">No-AI mode: use any free AI chat</p>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
              <li>Copy the prompt (transcript, your CV, the job description and the instructions).</li>
              <li>Paste it into ChatGPT, Claude or Gemini.</li>
              <li>Paste the AI&apos;s full reply below.</li>
            </ol>
            <button
              type="button"
              className={primary}
              onClick={() =>
                s
                  .copyPrompt(folder, reportLang)
                  .then(() => {
                    setCopied(true);
                    setLocalErr(null);
                  })
                  .catch((e) => setLocalErr((e as Error).message))
              }
            >
              {copied ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copied ? "Copied! Now paste it into the AI chat" : "Copy Prompt for ChatGPT / Claude / Gemini"}
            </button>
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={8}
              aria-label="AI reply"
              placeholder='Paste the reply here (the JSON starting with {"strengths": …)'
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-400 focus:bg-white"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => s.reset(folder)}>
                Cancel
              </Button>
              <button
                type="button"
                className={primary}
                disabled={!reply.trim()}
                onClick={() =>
                  s
                    .submitReply(folder, reply, reportLang)
                    .then(() => {
                      setReply("");
                      setLocalErr(null);
                    })
                    .catch((e) => setLocalErr((e as Error).message))
                }
              >
                Build the report
              </button>
            </div>
          </div>
        )}

        {stage === "report" && review?.report && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                {fmtDate(review.createdAt)} · {SOURCE_LABEL[review.source]}
                {review.fileName ? ` · ${review.fileName}` : ""}
                {review.via === "manual" ? " · via AI chat" : review.model ? ` · ${review.model}` : ""}
              </span>
              <div className="flex gap-1">
                {!(info?.mode === "manual" && !(review.source === "gemini" && !info?.routed)) && (
                  <Button size="sm" variant="ghost" onClick={() => s.swapExisting(folder, review, reportLang)} title="The speaker labels are reversed: swap them and re-analyze">
                    <ArrowLeftRight className="size-3.5" /> Speakers reversed?
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => remove(review.id)}>
                  <Trash2 className="size-3.5" /> Delete
                </Button>
                <Button size="sm" onClick={() => s.reset(folder)}>
                  <Upload className="size-3.5" /> New review
                </Button>
              </div>
            </div>
            <ReportCards report={review.report} lang={toLang(review.lang)} />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Cost hint before an analysis runs: the interview_analysis model, the audio_transcription engine, estimated tokens
 * (prompt context + transcript + report, plus the transcript again when the AI must label speakers) and a gentle note
 * when the model is premium.
 */
function CostHint({ info, segs, source, engine }: { info: Info; segs: RawSeg[]; source: ReviewSource; engine?: string }) {
  const { prefs } = useReviewJobs();
  const transcript = estimateTokens(segs.map((x) => x.text).join("\n"));
  const total = info.contextTokens + transcript + REPORT_OUTPUT_TOKENS + (speakersSeparated(segs) ? 0 : transcript);
  const k = total >= 1000 ? `~${Math.round(total / 1000)}K` : `~${Math.max(100, Math.round(total / 100) * 100)}`;
  const viaGemini = source === "gemini" && !info.routed;
  const external = info.mode === "manual" && !viaGemini;
  const model = viaGemini ? info.audio?.model : info.model;
  const premium = !external && costTier(model) === "premium";
  const transcription = source === "paste" ? "pasted transcript" : engine || engineLabel(info, prefs.localModel, prefs.speech);
  return (
    <div className="mt-2 text-right text-xs">
      <p className="text-slate-500">
        {k} tokens · {external ? "pasted into your AI chat (no API cost here)" : <>Analysis: <span className="font-mono">{model}</span></>}
      </p>
      <p className="text-slate-400">Transcription: {transcription}</p>
      {premium && (
        <p className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-1 text-left text-amber-800 ring-1 ring-amber-200">
          💎 {model} is a premium model: this review costs several times more than with a Sonnet, Flash or mini model. You can switch in Settings → AI Engine.
        </p>
      )}
    </div>
  );
}

const STATUS_BADGE = {
  needs_speakers: { text: "Speaker check needed", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  needs_report: { text: "Report pending", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  complete: null,
} as const;

function History({ reviews, onOpen, onDelete }: { reviews: ReviewRecord[]; onOpen: (r: ReviewRecord) => void; onDelete: (id: string) => void }) {
  if (!reviews.length) return null;
  return (
    <div className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
      <p className="text-sm font-semibold text-slate-900">Past reviews</p>
      <ul className="mt-2 divide-y divide-slate-100">
        {reviews.map((r) => {
          const badge = STATUS_BADGE[reviewStatus(r)];
          const preview = r.report?.strengths[0]?.point ?? r.report?.communication_feedback[0]?.observation ?? r.segs?.[0]?.text ?? "";
          return (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <button type="button" onClick={() => onOpen(r)} className="min-w-0 flex-1 text-left">
                <span className="flex items-center gap-2 text-sm font-medium text-slate-800">
                  {fmtDate(r.createdAt)} <span className="font-normal text-slate-500">· {SOURCE_LABEL[r.source]}</span>
                  {badge && <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${badge.cls}`}>{badge.text}</span>}
                </span>
                <span className="block truncate text-xs text-slate-500" dir="auto">
                  {preview}
                </span>
              </button>
              <button type="button" onClick={() => onDelete(r.id)} aria-label="Delete review" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600">
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Card({ title, tone, children }: { title: string; tone: "emerald" | "amber" | "sky" | "indigo"; children: React.ReactNode }) {
  const dot = { emerald: "bg-emerald-500", amber: "bg-amber-500", sky: "bg-sky-500", indigo: "bg-indigo-500" }[tone];
  return (
    <section className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
        <span className={`size-2 rounded-full ${dot}`} /> {title}
      </h3>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

const T = {
  en: { strengths: "What went well", missed: "Missed opportunities", comm: "Communication", next: "Prepare for the next round", transcript: "Transcript", why: "Why", prep: "How to answer", tip: "Try", interviewer: "Interviewer", me: "Me", fromJd: "JD", fromCv: "CV" },
  he: { strengths: "מה עבד טוב", missed: "הזדמנויות שהוחמצו", comm: "תקשורת והגשה", next: "הכנה לשלב הבא", transcript: "תמלול", why: "למה", prep: "איך לענות", tip: "טיפ", interviewer: "מראיין/ת", me: "אני", fromJd: "JD", fromCv: "CV" },
};

export function ReportCards({ report, lang }: { report: ReviewReport; lang: Lang }) {
  const t = lang === "he" ? T.he : T.en;
  const dir = isRtl(lang) ? "rtl" : "ltr";
  return (
    <div className="space-y-4" dir={dir} lang={lang}>
      {report.strengths.length > 0 && (
        <Card title={t.strengths} tone="emerald">
          {report.strengths.map((s, i) => (
            <div key={i}>
              <p className="text-sm font-medium text-slate-900">{s.point}</p>
              {s.evidence && (
                <p className="mt-0.5 text-sm text-slate-500" dir="auto">
                  &ldquo;{s.evidence}&rdquo;
                </p>
              )}
            </div>
          ))}
        </Card>
      )}
      {report.missed_opportunities.length > 0 && (
        <Card title={t.missed} tone="amber">
          {report.missed_opportunities.map((m, i) => (
            <div key={i}>
              <p className="text-sm font-medium text-slate-900">
                {m.item}
                {/jd|cv/i.test(m.source) && (
                  <span className="ms-2 rounded-full bg-amber-50 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase text-amber-700 ring-1 ring-amber-200">
                    {/jd/i.test(m.source) ? t.fromJd : t.fromCv}
                  </span>
                )}
              </p>
              {m.how_to_use && <p className="mt-0.5 text-sm text-slate-600">{m.how_to_use}</p>}
            </div>
          ))}
        </Card>
      )}
      {report.communication_feedback.length > 0 && (
        <Card title={t.comm} tone="sky">
          {report.communication_feedback.map((c, i) => (
            <div key={i}>
              <p className="text-sm font-medium text-slate-900">{c.observation}</p>
              {c.tip && (
                <p className="mt-0.5 text-sm text-slate-600">
                  <span className="font-semibold text-sky-700">{t.tip}: </span>
                  {c.tip}
                </p>
              )}
            </div>
          ))}
        </Card>
      )}
      {report.next_interview_questions.length > 0 && (
        <Card title={t.next} tone="indigo">
          {report.next_interview_questions.map((q, i) => (
            <div key={i} className="rounded-lg bg-indigo-50/50 p-3 ring-1 ring-indigo-100">
              <p className="text-sm font-semibold text-slate-900">
                {i + 1}. {q.question}
              </p>
              {q.why && (
                <p className="mt-1 text-sm text-slate-600">
                  <span className="font-semibold text-slate-700">{t.why}: </span>
                  {q.why}
                </p>
              )}
              {q.prep && (
                <p className="mt-1 text-sm text-slate-600">
                  <span className="font-semibold text-indigo-700">{t.prep}: </span>
                  {q.prep}
                </p>
              )}
            </div>
          ))}
        </Card>
      )}
      {report.transcript.length > 0 && (
        <details className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">
            {t.transcript} <span className="font-normal text-slate-500">({report.transcript.length})</span>
          </summary>
          <div className="mt-3 max-h-[28rem] space-y-2 overflow-y-auto">
            {report.transcript.map((l, i) => (
              <p key={i} className="text-sm text-slate-700" dir="auto">
                <span className={`me-2 text-[11px] font-semibold uppercase ${l.speaker === "interviewer" ? "text-slate-500" : "text-indigo-700"}`}>
                  {l.speaker === "interviewer" ? t.interviewer : t.me}
                </span>
                {l.text}
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
