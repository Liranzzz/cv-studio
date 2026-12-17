"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { toLang, type Lang } from "@/lib/languages";
import {
  AUDIO_EXT,
  MAX_UPLOAD_MB,
  OPENAI_MAX_MB,
  assignRoles,
  guessSwap,
  mergeRuns,
  reviewStatus,
  rolesKnown,
  speakersSeparated,
  type AudioRoute,
  type Line,
  type RawSeg,
  type ReviewRecord,
  type ReviewReport,
  type ReviewSource,
} from "@/lib/interviewReview";

/**
 * Post-Interview Review jobs, held at the app level (app/layout.tsx) instead of inside the job card, so a transcription
 * or analysis keeps running while the user moves between jobs and tabs. One job per company folder. Shows a floating
 * progress banner (with a link back to the job when it finishes) and asks the browser to confirm closing the tab while
 * a local transcription or an upload is in flight. Cloud results are saved by the server the moment they arrive.
 */

export type Info = {
  audio: { route: AudioRoute; model: string; onePass: boolean };
  mode: "auto" | "manual";
  provider: string;
  model: string;
  routed: boolean;
  contextTokens: number;
  lang: Lang;
  reviews: ReviewRecord[];
};
export type Progress = { label: string; pct?: number; detail?: string };
/** Transcript waiting for the speaker check. report: already analyzed (Gemini one-pass, or AI-labeled speakers). */
export type Pending = { segs: RawSeg[]; source: ReviewSource; fileName?: string; report?: ReviewReport; model?: string; reviewId?: string; engine?: string; swap: boolean };
export type Stage = "input" | "working" | "speakers" | "bridge" | "report";
type Busy = "upload" | "local" | "cloud" | "analyze" | null;

export type Job = {
  folder: string;
  company: string;
  stage: Stage;
  busy: Busy;
  progress: Progress | null;
  error: string | null;
  notice: string | null;
  pending: Pending | null;
  bridge: Pending | null;
  review: ReviewRecord | null;
  /** Finished while the user was elsewhere: the banner offers a link back. */
  unseen: boolean;
};

export const LOCAL_MODELS = [
  { id: "auto", label: "Auto (best for the spoken language)" },
  { id: "ivrit-ai/whisper-large-v3-turbo-onnx", label: "Hebrew-tuned · ivrit.ai Whisper Turbo (~600 MB, WebGPU)" },
  { id: "Xenova/whisper-small", label: "Whisper Small · multilingual (~300 MB)" },
  { id: "onnx-community/whisper-base", label: "Whisper Base · fastest (~150 MB)" },
];
export const shortModel = (id: string) => id.split("/").pop() ?? id;

const blank = (folder: string, company: string): Job => ({ folder, company, stage: "input", busy: null, progress: null, error: null, notice: null, pending: null, bridge: null, review: null, unseen: false });
const mb = (n: number) => `${(n / 1048576).toFixed(n > 10 * 1048576 ? 0 : 1)} MB`;

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(d.error ?? `Request failed (${res.status}).`), { data: d, status: res.status });
  return d;
}

/** Multipart upload with progress (fetch has no upload progress); abortable. */
function upload<T>(url: string, form: FormData, onProgress: (f: number) => void, onXhr: (x: XMLHttpRequest) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    onXhr(x);
    x.open("POST", url);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.upload.onload = () => onProgress(1);
    x.onload = () => {
      let d: T & { error?: string };
      try {
        d = JSON.parse(x.responseText);
      } catch {
        return reject(Object.assign(new Error(x.status === 413 ? `The file is too large to upload (max ${MAX_UPLOAD_MB} MB).` : `Upload failed (${x.status}).`), { status: x.status }));
      }
      if (x.status >= 200 && x.status < 300) resolve(d);
      else reject(Object.assign(new Error(d.error ?? `Upload failed (${x.status}).`), { status: x.status, data: d }));
    };
    x.onerror = () => reject(new Error("Upload failed. Is the dashboard still running?"));
    x.onabort = () => reject(Object.assign(new Error("Cancelled."), { cancelled: true }));
    x.send(form);
  });
}

/** Decode any browser-supported audio to 16 kHz Float32 channels (stereo kept when the two channels really differ). */
async function decodeAudio(file: File): Promise<{ channels: Float32Array[]; seconds: number }> {
  const ctx = new OfflineAudioContext(1, 16000, 16000); // decodeAudioData resamples to the context's 16 kHz
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("This browser can't decode that audio file. Convert it to .m4a, .mp3 or .wav and try again.");
  }
  const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i));
  if (chans.length === 2) {
    // Many "stereo" files are mono duplicated; and a channel that is ~silent carries no second speaker.
    let diff = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < chans[0].length; i += 16) {
      diff += Math.abs(chans[0][i] - chans[1][i]);
      e0 += Math.abs(chans[0][i]);
      e1 += Math.abs(chans[1][i]);
    }
    const loud = Math.max(e0, e1) || 1;
    if (diff / loud > 0.15 && Math.min(e0, e1) / loud > 0.05) return { channels: chans.map((c) => c.slice()), seconds: buf.duration };
    const mono = new Float32Array(chans[0].length);
    for (let i = 0; i < mono.length; i++) mono[i] = (chans[0][i] + chans[1][i]) / 2;
    return { channels: [mono], seconds: buf.duration };
  }
  return { channels: [chans[0].slice()], seconds: buf.duration };
}

/** The labeled lines for the speaker check (swap applied). */
export function rolesFor(p: Pending): Line[] {
  const flip = (s?: string) => (p.swap ? (s === "interviewer" ? "candidate" : s === "candidate" ? "interviewer" : s) : s);
  const segs = p.report ? p.report.transcript : assignRoles(p.segs, p.swap && !rolesKnown(p.segs));
  const lines = p.report || rolesKnown(p.segs) ? segs.map((l) => ({ ...l, speaker: flip(l.speaker) })) : segs;
  return mergeRuns(lines).flatMap((s) => (s.speaker === "interviewer" || s.speaker === "candidate" ? [{ speaker: s.speaker, text: s.text }] : []));
}

type Prefs = { speech: string; localModel: string };
/** Desktop recorder: which stereo channel is the interviewer (the other one is the candidate's microphone). */
export type StereoChannels = "left-interviewer" | "right-interviewer";
/** kept: the original audio is already saved in the job's recordings/ folder (desktop recorder imports). */
type FileOpts = { stereoChannels?: StereoChannels | null; kept?: boolean };
/** A recording handed over by the desktop recorder that has no matching job yet: waits until the user picks one. */
/** recording: where the audio is kept, relative to CV_HOME (recordings/<file> until a job is picked). */
export type PendingImport = { id: string; company: string; fileName: string; file: File; stereoChannels: StereoChannels | null; recording: string };

type Ctx = {
  jobs: Record<string, Job>;
  info: Record<string, Info>;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  job: (folder: string, company: string) => Job;
  loadInfo: (folder: string) => Promise<Info | null>;
  startFile: (folder: string, company: string, file: File, lang: Lang, opts?: FileOpts) => void;
  /** ?importId= from the desktop recorder: fetch the recording (one time) and transcribe it for its job. */
  queueImport: (importId: string) => Promise<void>;
  pendingImport: PendingImport | null;
  claimImport: (folder: string, company: string) => void;
  requestOpen: (folder: string) => void;
  startPaste: (folder: string, company: string, segs: RawSeg[], lang: Lang) => void;
  setSwap: (folder: string, swap: boolean) => void;
  confirmSpeakers: (folder: string, lang: Lang) => void;
  copyPrompt: (folder: string, lang: Lang) => Promise<void>;
  submitReply: (folder: string, reply: string, lang: Lang) => Promise<void>;
  open: (folder: string, company: string, r: ReviewRecord) => void;
  swapExisting: (folder: string, r: ReviewRecord, lang: Lang) => void;
  remove: (folder: string, id: string) => Promise<void>;
  reset: (folder: string) => void;
  cancel: (folder: string) => void;
  dismissError: (folder: string) => void;
  markSeen: (folder: string) => void;
  /** Banner "Open" → the page switches to CV Studio and this folder; StudioTab opens the review view and clears it. */
  openRequest: { folder: string; n: number } | null;
  clearOpenRequest: () => void;
};

const ReviewJobsContext = createContext<Ctx | null>(null);
export const useReviewJobs = () => {
  const c = useContext(ReviewJobsContext);
  if (!c) throw new Error("useReviewJobs must be used inside <ReviewJobsProvider>");
  return c;
};
/** Like useReviewJobs, but null outside the provider (components that work without it). */
export const useReviewJobsOptional = () => useContext(ReviewJobsContext);

const PREFS_KEY = "cvstudio.review.prefs";

export function ReviewJobsProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [prefs, setPrefsState] = useState<Prefs>({ speech: "", localModel: "auto" });
  const [openRequest, setOpenRequest] = useState<{ folder: string; n: number } | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const importsTaken = useRef(new Set<string>());
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const infoRef = useRef(info);
  infoRef.current = info;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const workers = useRef(new Map<string, Worker>());
  const xhrs = useRef(new Map<string, XMLHttpRequest>());
  /** Bumped by cancel/reset so a superseded run stops updating the job. */
  const runs = useRef(new Map<string, number>());
  const visible = useRef(new Set<string>());

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
      if (p) setPrefsState((s) => ({ ...s, ...p }));
    } catch {
      /* ignore */
    }
  }, []);
  const setPrefs = useCallback((p: Partial<Prefs>) => {
    setPrefsState((s) => {
      const next = { ...s, ...p };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const get = (folder: string) => jobsRef.current[folder];
  const patch = useCallback((folder: string, p: Partial<Job> | ((j: Job) => Partial<Job>)) => {
    setJobs((all) => {
      const cur = all[folder] ?? blank(folder, "");
      const next = { ...cur, ...(typeof p === "function" ? p(cur) : p) };
      jobsRef.current = { ...all, [folder]: next };
      return jobsRef.current;
    });
  }, []);
  const runId = (folder: string) => {
    const n = (runs.current.get(folder) ?? 0) + 1;
    runs.current.set(folder, n);
    return n;
  };
  const live = (folder: string, n: number) => runs.current.get(folder) === n;

  const remember = (folder: string, r: ReviewRecord) =>
    setInfo((all) => (all[folder] ? { ...all, [folder]: { ...all[folder], reviews: [r, ...all[folder].reviews.filter((x) => x.id !== r.id)] } } : all));

  const loadInfo = useCallback(async (folder: string) => {
    const res = await fetch(`/api/interview-review?folder=${encodeURIComponent(folder)}`);
    const d = (await res.json().catch(() => ({}))) as Info & { error?: string };
    if (!res.ok) {
      patch(folder, { error: d.error ?? "Couldn't load Interview Review." });
      return null;
    }
    // A 200 that isn't the expected JSON (e.g. mid-restart) must not leave an Info without audio/reviews behind.
    const inf: Info = { ...d, audio: d.audio ?? { route: "local", model: "", onePass: false }, reviews: Array.isArray(d.reviews) ? d.reviews : [], lang: toLang(d.lang) };
    infoRef.current = { ...infoRef.current, [folder]: inf }; // readable right away (startFile right after this)
    setInfo((all) => ({ ...all, [folder]: inf }));
    return inf;
  }, [patch]);

  const finish = (folder: string, p: Partial<Job>) => patch(folder, { ...p, busy: null, progress: null, unseen: !visible.current.has(folder) });
  const fail = (folder: string, e: unknown) => {
    const err = e as Error & { cancelled?: boolean };
    if (err.cancelled) return;
    patch(folder, (j) => ({ error: err.message, busy: null, progress: null, stage: j.pending ? "speakers" : "input", unseen: !visible.current.has(folder) }));
  };

  const openBridge = (folder: string, p: Pending) => finish(folder, { stage: "bridge", bridge: p, pending: null });
  const showReview = (folder: string, r: ReviewRecord) => {
    remember(folder, r);
    finish(folder, { review: r, pending: null, stage: "report" });
  };

  // ---------- analysis ----------
  const analyze = async (folder: string, p: Pending, segs: RawSeg[], lang: Lang) => {
    const inf = infoRef.current[folder];
    const viaGemini = p.source === "gemini" && !inf?.routed;
    if (inf?.mode === "manual" && !viaGemini) {
      // Keep the verified transcript, then hand over to the copy-paste bridge.
      try {
        const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", { action: "transcript", folder, segs, lang, source: p.source, fileName: p.fileName, id: p.reviewId, status: rolesKnown(segs) ? "needs_report" : undefined });
        remember(folder, review);
        return openBridge(folder, { ...p, segs, reviewId: review.id });
      } catch (e) {
        return fail(folder, e);
      }
    }
    const n = runId(folder);
    const model = viaGemini ? inf?.audio?.model : inf?.model;
    patch(folder, { stage: "working", busy: "analyze", error: null, progress: { label: `Analyzing the interview with ${model || inf?.provider || "your AI"}… (about a minute)`, detail: "You can switch to other jobs meanwhile; the result is saved automatically." } });
    try {
      const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", {
        action: "ai",
        folder,
        company: get(folder)?.company,
        segs,
        lang,
        source: p.source,
        fileName: p.fileName,
        id: p.reviewId,
      });
      if (!live(folder, n)) return remember(folder, review);
      proceed(folder, review);
    } catch (e) {
      if (!live(folder, n)) return;
      const err = e as Error & { data?: { manual?: boolean } };
      if (err.data?.manual) return openBridge(folder, { ...p, segs });
      fail(folder, e);
    }
  };

  /** Continue from a saved review according to its status. auto=false (opened from history): never starts an AI call. */
  const proceed = (folder: string, r: ReviewRecord, auto = true) => {
    remember(folder, r);
    const status = reviewStatus(r);
    const base = { source: r.source, fileName: r.fileName, reviewId: r.id, model: r.model, engine: r.engine };
    if (status === "complete" && r.report) return showReview(folder, r);
    if (status === "needs_speakers" && r.report) return finish(folder, { stage: "speakers", review: r, pending: { ...base, segs: r.report.transcript, report: r.report, swap: false } });
    const segs = r.segs ?? [];
    if (status === "needs_speakers" && (speakersSeparated(segs) || rolesKnown(segs))) {
      return finish(folder, { stage: "speakers", pending: { ...base, segs, swap: !rolesKnown(segs) && guessSwap(segs) } });
    }
    // Unknown speakers (mono / unlabeled paste): the AI labels them, then the check. Verified roles: straight to the report.
    if (auto && segs.length) return analyze(folder, { ...base, segs, swap: false }, segs, toLang(r.lang));
    finish(folder, { stage: "speakers", pending: { ...base, segs, swap: false } });
  };

  // ---------- inputs ----------
  const transcribeLocal = async (folder: string, file: File, lang: Lang, n: number, opts: FileOpts = {}) => {
    if (!opts.kept) {
      // The browser transcribes, so the server never sees the audio: keep the original in <folder>/recordings/ first.
      patch(folder, { stage: "working", busy: "upload", error: null, progress: { label: `Saving the recording to ${folder}/recordings/…` } });
      const form = new FormData();
      form.set("folder", folder);
      form.set("file", file);
      await upload("/api/interview-review/recording", form, () => {}, (x) => xhrs.current.set(folder, x));
      xhrs.current.delete(folder);
      if (!live(folder, n)) return;
    }
    patch(folder, { stage: "working", busy: "local", error: null, progress: { label: "Decoding audio…" } });
    const { channels, seconds } = await decodeAudio(file);
    if (!live(folder, n)) return;
    const stereo = channels.length === 2;
    const speech = prefsRef.current.speech || lang;
    patch(folder, {
      notice: `${seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`} of audio · ${stereo ? "stereo: each channel is one speaker" : "mono: speakers are separated from the content"} · transcribed on this computer, the audio never leaves it.`,
    });
    workers.current.get(folder)?.terminate();
    const w = new Worker(new URL("../lib/whisper.worker.ts", import.meta.url), { type: "module" });
    workers.current.set(folder, w);
    let engine = "";
    const result = await new Promise<{ segs: RawSeg[]; engine: string }>((resolve, reject) => {
      w.onmessage = (e) => {
        const m = e.data;
        const accel = (d: string) => (d === "webgpu" ? "WebGPU" : "CPU/WASM");
        if (m.type === "ready") engine = `Local Whisper · ${m.model} · ${accel(m.device)}`;
        if (m.type === "status" && m.stage === "load") patch(folder, { progress: { label: "Downloading the speech model (first time only; cached afterwards)…", pct: m.progress } });
        if (m.type === "status" && m.stage === "transcribe")
          patch(folder, { progress: { label: `Transcribing locally… ${m.done}/${m.total} parts`, pct: m.total ? m.done / m.total : undefined, detail: engine.replace("Local Whisper · ", "Model: ").replace(/ · (WebGPU|CPU\/WASM)$/, " · Acceleration: $1") } });
        if (m.type === "done") resolve({ segs: m.segs as RawSeg[], engine: engine || `Local Whisper · ${m.model} · ${accel(m.device)}` });
        if (m.type === "error") reject(new Error(`Local transcription failed: ${m.message}`));
      };
      w.onerror = (e) => reject(new Error(`Local transcription failed: ${e.message || "the worker crashed (the file may be too long for this browser's memory)"}`));
      w.postMessage({ type: "run", model: prefsRef.current.localModel || "auto", language: speech, channels }, channels.map((c) => c.buffer));
    });
    w.terminate();
    workers.current.delete(folder);
    if (!live(folder, n)) return;
    // Desktop recorder stereo: the channel layout says who is who, so the roles are known (no speaker check needed).
    const roleOf = (sp?: string) =>
      opts.stereoChannels && stereo && (sp === "S1" || sp === "S2") ? ((sp === "S1") === (opts.stereoChannels === "left-interviewer") ? "interviewer" : "candidate") : sp;
    const segs = result.segs.map((s) => ({ speaker: roleOf(s.speaker), text: s.text }));
    if (!segs.length) throw new Error("No speech was found in this recording.");
    // Save the transcript right away: closing the tab from here on loses nothing.
    const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", { action: "transcript", folder, segs, lang, source: "local", fileName: file.name, engine: result.engine });
    if (live(folder, n)) proceed(folder, review);
  };

  const startFile = useCallback((folder: string, company: string, file: File, lang: Lang, opts: FileOpts = {}) => {
    patch(folder, { ...blank(folder, company), company, stage: "input" });
    if (!AUDIO_EXT.test(file.name)) return patch(folder, { error: "Unsupported file type. Drop an .m4a, .mp3, .wav or .webm recording." });
    if (file.size > MAX_UPLOAD_MB * 1048576) return patch(folder, { error: `This file is ${mb(file.size)}; the limit is ${MAX_UPLOAD_MB} MB. Export the audio only (not video), or at a lower bitrate.` });
    const n = runId(folder);
    let route = infoRef.current[folder]?.audio?.route ?? "local";
    if (route === "openai" && file.size > OPENAI_MAX_MB * 1048576) {
      route = "local";
      patch(folder, { notice: `This file is ${mb(file.size)}, above OpenAI's ${OPENAI_MAX_MB} MB limit, so it's transcribed locally instead.` });
    }
    (async () => {
      try {
        if (route === "local") return await transcribeLocal(folder, file, lang, n, opts);
        const inf = infoRef.current[folder];
        const via =
          route === "gemini"
            ? inf?.audio?.onePass
              ? `Gemini (${inf.audio.model}) is listening to the interview and writing the report… (1 to 3 minutes)`
              : `Gemini (${inf?.audio?.model}) is transcribing and separating speakers…`
            : "OpenAI is transcribing and separating speakers… (about a minute per 10 minutes of audio)";
        patch(folder, { stage: "working", busy: "upload", error: null, progress: { label: `Uploading ${mb(file.size)}…`, pct: 0 } });
        const form = new FormData();
        form.set("folder", folder);
        form.set("company", company);
        form.set("lang", lang);
        form.set("speech", prefsRef.current.speech || lang);
        form.set("file", file);
        form.set("kept", opts.kept ? "1" : "0"); // the server keeps the original in <folder>/recordings/ otherwise
        const d = await upload<{ review: ReviewRecord }>(
          "/api/interview-review/transcribe",
          form,
          (f) =>
            live(folder, n) &&
            patch(folder, f < 1 ? { progress: { label: `Uploading ${mb(file.size)}…`, pct: f } } : { busy: "cloud", progress: { label: via, detail: "Uploaded. You can close this tab or switch jobs: the server saves the result to this company's folder." } }),
          (x) => xhrs.current.set(folder, x),
        );
        xhrs.current.delete(folder);
        if (live(folder, n)) proceed(folder, d.review);
        else remember(folder, d.review);
      } catch (e) {
        xhrs.current.delete(folder);
        const err = e as Error & { status?: number };
        if (!live(folder, n)) return;
        if (err.status === 409) return transcribeLocal(folder, file, lang, n, { ...opts, kept: true }) // the server kept it.catch((x) => fail(folder, x));
        fail(folder, e);
      }
    })();
  }, [patch]);

  const startPaste = useCallback((folder: string, company: string, segs: RawSeg[], lang: Lang) => {
    patch(folder, { ...blank(folder, company), company });
    if (!segs.length) return patch(folder, { error: "No speech was found in this transcript." });
    (async () => {
      try {
        const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", { action: "transcript", folder, segs, lang, source: "paste" });
        proceed(folder, review);
      } catch (e) {
        fail(folder, e);
      }
    })();
  }, [patch]);

  const setSwap = useCallback((folder: string, swap: boolean) => patch(folder, (j) => ({ pending: j.pending ? { ...j.pending, swap } : null })), [patch]);

  const confirmSpeakers = useCallback((folder: string, lang: Lang) => {
    const j = get(folder);
    const p = j?.pending;
    if (!p) return;
    patch(folder, { error: null });
    if (p.report && !p.swap && p.reviewId) {
      (async () => {
        try {
          const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", { action: "confirm", folder, id: p.reviewId });
          showReview(folder, review);
        } catch (e) {
          fail(folder, e);
        }
      })();
      return;
    }
    const segs: RawSeg[] = rolesFor(p).map((l) => ({ speaker: l.speaker, text: l.text }));
    analyze(folder, { ...p, swap: false }, segs, lang);
  }, [patch]);

  const copyPrompt = useCallback(async (folder: string, lang: Lang) => {
    const p = get(folder)?.bridge;
    if (!p) return;
    const { prompt } = await post<{ prompt: string }>("/api/interview-review/analyze", { action: "prompt", folder, company: get(folder)?.company, segs: p.segs, lang, source: p.source });
    await navigator.clipboard.writeText(prompt);
  }, []);

  const submitReply = useCallback(async (folder: string, reply: string, lang: Lang) => {
    const p = get(folder)?.bridge;
    if (!p) return;
    const { review } = await post<{ review: ReviewRecord }>("/api/interview-review/analyze", { action: "reply", folder, segs: p.segs, reply, lang, source: p.source, fileName: p.fileName, id: p.reviewId });
    patch(folder, { bridge: null });
    proceed(folder, review, false);
  }, [patch]);

  const open = useCallback((folder: string, company: string, r: ReviewRecord) => {
    runId(folder);
    patch(folder, { ...blank(folder, company), company });
    proceed(folder, r, false);
  }, [patch]);

  const swapExisting = useCallback((folder: string, r: ReviewRecord, lang: Lang) => {
    if (!r.report) return;
    const segs: RawSeg[] = r.report.transcript.map((l) => ({ speaker: l.speaker === "interviewer" ? "candidate" : "interviewer", text: l.text }));
    analyze(folder, { segs, source: r.source, fileName: r.fileName, reviewId: r.id, swap: false }, segs, lang);
  }, []);

  const requestOpen = useCallback((folder: string) => setOpenRequest({ folder, n: Date.now() }), []);

  /** Start a recorder import for a folder, in that job's Interview Review language. */
  const runImport = async (folder: string, company: string, imp: Omit<PendingImport, "id">) => {
    const inf = infoRef.current[folder] ?? (await loadInfo(folder));
    startFile(folder, company || imp.company, imp.file, inf?.lang ?? "en", { stereoChannels: imp.stereoChannels, kept: true });
  };

  const queueImport = useCallback(async (importId: string) => {
    if (importsTaken.current.has(importId)) return; // React dev double effects / reloads: fetch once
    importsTaken.current.add(importId);
    const res = await fetch(`/api/interview-review/import?id=${encodeURIComponent(importId)}`);
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      alert(d.error ?? "Couldn't load the recording from the desktop recorder.");
      return;
    }
    let meta: { fileName?: string; company?: string; folder?: string | null; stereoChannels?: StereoChannels | null; recording?: string } = {};
    try {
      meta = JSON.parse(decodeURIComponent(res.headers.get("X-Import-Meta") ?? "%7B%7D"));
    } catch {
      /* metadata is optional */
    }
    const blob = await res.blob();
    const imp = {
      company: meta.company ?? "",
      fileName: meta.fileName ?? "interview.wav",
      file: new File([blob], meta.fileName ?? "interview.wav", { type: blob.type }),
      stereoChannels: meta.stereoChannels ?? null,
      recording: meta.recording ?? "",
    };
    if (meta.folder) {
      requestOpen(meta.folder);
      await runImport(meta.folder, imp.company, imp);
    } else setPendingImport({ id: importId, ...imp });
  }, [requestOpen]);

  const claimImport = useCallback((folder: string, company: string) => {
    const imp = pendingImport;
    if (!imp) return;
    setPendingImport(null);
    (async () => {
      // It waited in <CV_HOME>/recordings/: move it into this job's recordings/ before transcribing.
      if (imp.recording.startsWith("recordings/")) {
        try {
          await post("/api/interview-review/recording", { folder, name: imp.recording.slice("recordings/".length) });
        } catch (e) {
          alert(`${(e as Error).message} The recording stays in ${imp.recording}.`);
        }
      }
      runImport(folder, company, imp);
    })();
  }, [pendingImport]);

  const stopWork = (folder: string) => {
    runId(folder);
    workers.current.get(folder)?.terminate();
    workers.current.delete(folder);
    xhrs.current.get(folder)?.abort();
    xhrs.current.delete(folder);
  };
  const reset = useCallback((folder: string) => {
    stopWork(folder);
    patch(folder, (j) => blank(folder, j.company));
  }, [patch]);
  const cancel = reset;

  const remove = useCallback(async (folder: string, id: string) => {
    await fetch(`/api/interview-review?folder=${encodeURIComponent(folder)}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setInfo((all) => (all[folder] ? { ...all, [folder]: { ...all[folder], reviews: all[folder].reviews.filter((r) => r.id !== id) } } : all));
    if (get(folder)?.review?.id === id || get(folder)?.pending?.reviewId === id) reset(folder);
  }, [reset]);

  const dismissError = useCallback((folder: string) => patch(folder, { error: null }), [patch]);
  const markSeen = useCallback((folder: string) => {
    visible.current.add(folder);
    if (jobsRef.current[folder]?.unseen) patch(folder, { unseen: false });
  }, [patch]);
  const markHidden = (folder: string) => visible.current.delete(folder);

  const job = useCallback((folder: string, company: string) => jobsRef.current[folder] ?? jobs[folder] ?? blank(folder, company), [jobs]);

  // Leaving the page mid-way would lose a local transcription or an unfinished upload.
  const unsafe = Object.values(jobs).some((j) => j.busy === "local" || j.busy === "upload");
  useEffect(() => {
    if (!unsafe) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsafe]);

  const value = useMemo<Ctx & { markHidden: (f: string) => void }>(
    () => ({
      jobs,
      info,
      prefs,
      setPrefs,
      job,
      loadInfo,
      startFile,
      queueImport,
      pendingImport,
      claimImport,
      requestOpen,
      startPaste,
      setSwap,
      confirmSpeakers,
      copyPrompt,
      submitReply,
      open,
      swapExisting,
      remove,
      reset,
      cancel,
      dismissError,
      markSeen,
      markHidden,
      openRequest,
      clearOpenRequest: () => setOpenRequest(null),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [jobs, info, prefs, openRequest, pendingImport],
  );

  return (
    <ReviewJobsContext.Provider value={value}>
      {children}
      {pendingImport && (
        <div className="fixed bottom-4 left-4 z-50 w-80 rounded-xl bg-white p-3 text-sm shadow-lg ring-1 ring-indigo-200" role="status">
          <p className="font-medium text-slate-800">🎙️ Recording received{pendingImport.company ? ` for ${pendingImport.company}` : ""}</p>
          <p className="mt-0.5 text-xs text-slate-500">Saved in {pendingImport.recording || pendingImport.fileName}. Open a job in CV Studio → Interview Review to transcribe it there; it moves into that job&apos;s recordings/ folder.</p>
        </div>
      )}
      <JobsBanner jobs={Object.values(jobs)} onOpen={(folder) => setOpenRequest({ folder, n: Date.now() })} onDismiss={(folder) => patch(folder, { unseen: false })} onCancel={cancel} />
    </ReviewJobsContext.Provider>
  );
}

/** Lets the review view tell the store whether the user is looking at it (finished jobs then need no banner). */
export function useReviewVisibility(folder: string, active: boolean) {
  const c = useContext(ReviewJobsContext) as (Ctx & { markHidden: (f: string) => void }) | null;
  useEffect(() => {
    if (!c) return;
    if (active) c.markSeen(folder);
    else c.markHidden(folder);
    return () => c.markHidden(folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, active]);
}

function JobsBanner({ jobs, onOpen, onDismiss, onCancel }: { jobs: Job[]; onOpen: (folder: string) => void; onDismiss: (folder: string) => void; onCancel: (folder: string) => void }) {
  const shown = jobs.filter((j) => j.busy || j.unseen);
  if (!shown.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2" aria-live="polite">
      {shown.map((j) => {
        const name = j.company || j.folder.replace(/_/g, " ");
        const pct = j.progress?.pct;
        const doing = j.progress?.label.startsWith("Downloading") ? "Downloading the speech model" : j.progress?.label.startsWith("Decoding") ? "Preparing audio" : j.busy === "local" ? "Transcribing interview" : j.busy === "upload" ? "Uploading interview" : j.busy === "cloud" ? "Transcribing interview" : "Analyzing interview";
        return (
          <div key={j.folder} className="rounded-xl bg-white p-3 shadow-lg ring-1 ring-slate-200" role="status">
            {j.busy ? (
              <>
                <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                  <Loader2 className="size-4 shrink-0 animate-spin text-indigo-600" />
                  <span className="min-w-0 flex-1 truncate">
                    {doing} for {name}…{pct !== undefined ? ` ${Math.round(pct * 100)}%` : ""}
                  </span>
                  {(j.busy === "local" || j.busy === "upload") && (
                    <button onClick={() => onCancel(j.folder)} className="text-xs text-slate-500 hover:text-rose-600" aria-label={`Cancel for ${name}`}>
                      Cancel
                    </button>
                  )}
                </div>
                {pct !== undefined && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${Math.round(pct * 100)}%` }} />
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 text-sm">
                {j.error ? <X className="size-4 shrink-0 text-rose-600" /> : <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />}
                <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                  {j.error ? `Interview review for ${name} needs attention` : j.stage === "speakers" ? `Transcript ready for ${name}` : `Interview review ready for ${name}`}
                </span>
                <button onClick={() => onOpen(j.folder)} className="shrink-0 text-xs font-semibold text-indigo-700 hover:underline">
                  Open →
                </button>
                <button onClick={() => onDismiss(j.folder)} className="shrink-0 text-slate-400 hover:text-slate-700" aria-label="Dismiss">
                  <X className="size-3.5" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
