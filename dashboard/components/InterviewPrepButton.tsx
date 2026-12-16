"use client";

import { useEffect, useState } from "react";
import { Check, ClipboardCopy, FolderOpen, Info, Loader2, MonitorSmartphone, RefreshCw, X } from "lucide-react";
import { Button, LinkButton, api } from "./ui";
import { LangSelect } from "./LangSelect";
import { langName, type Lang } from "@/lib/languages";
import { INTERVIEWER_NOTE_MAX, INTERVIEW_STAGES, type InterviewStage } from "@/lib/interviewStages";

/** Which round the prep is built for (none = the general hiring-manager + recruiter brief) and an optional interviewer note. */
export type PrepFocus = { stage: InterviewStage | null; note: string };
export const NO_FOCUS: PrepFocus = { stage: null, note: "" };

type GenerateOptions = { lang?: Lang; focus?: PrepFocus };

type Result = { ok?: boolean; manual?: boolean; prompt?: string; warnings?: string[] };

const PREP_FILE = "interview_prep.html";
const prepUrl = (folder: string) => `/api/cv/interview-prep?folder=${encodeURIComponent(folder)}`;

/** "Dec 13, 16:52": when the prep file was generated. */
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Interview Prep state for one company folder, shared by the compact button (Applied Radar rows) and the full
 * CV Studio workspace view. State is keyed by folder, so switching companies mid-build never shows the wrong state.
 * - Not generated yet: generate (AI provider, or the Manual copy-paste dialog).
 * - Already generated: open is a plain link (no AI call, never overwrites); regenerate asks for confirmation first.
 */
export function useInterviewPrep({ folder, company, prepAt, onChanged }: { folder: string; company: string; prepAt: string | null; onChanged: () => void }) {
  const [busy, setBusy] = useState<Record<string, true>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [manual, setManual] = useState<{ folder: string; company: string; prompt: string; lang?: Lang; stage?: InterviewStage } | null>(null);
  // Flips to "ready" the moment a build succeeds, before the folder list reloads.
  const [built, setBuilt] = useState<Record<string, string>>({});
  const builtAt = built[folder] ?? null;
  const readyAt = builtAt && (!prepAt || builtAt > prepAt) ? builtAt : prepAt;

  const done = (f: string) => {
    setBuilt((b) => ({ ...b, [f]: new Date().toISOString() }));
    onChanged();
    // Opened after an await, so a strict popup blocker may stop it; the view has already switched to "Open" anyway.
    window.open(prepUrl(f), "_blank", "noopener");
  };

  /**
   * `lang`: CV Studio's per-job choice (else the server uses Settings' prep_language). `focus`: the interview stage and
   * interviewer note; they shape the AI prompt and, in Manual mode, the prompt to copy.
   */
  async function generate({ lang, focus }: GenerateOptions = {}) {
    const interviewStage = focus?.stage ?? undefined;
    const interviewerContext = focus?.note.trim() || undefined;
    if (readyAt && !confirm("Regenerate Interview Prep? This will overwrite the existing file.")) return;
    const f = folder;
    setBusy((b) => ({ ...b, [f]: true }));
    setErrors(({ [f]: _, ...rest }) => rest);
    try {
      const res = await api<Result>("/api/cv/interview-prep", { method: "POST", json: { folderName: f, company, lang, interviewStage, interviewerContext } });
      if (res.manual && res.prompt) setManual({ folder: f, company, prompt: res.prompt, lang, stage: interviewStage });
      else done(f);
    } catch (e) {
      setErrors((x) => ({ ...x, [f]: (e as Error).message }));
    } finally {
      setBusy(({ [f]: _, ...rest }) => rest);
    }
  }

  const dialog = manual && (
    <ManualPrepDialog
      folder={manual.folder}
      company={manual.company}
      prompt={manual.prompt}
      lang={manual.lang}
      stage={manual.stage}
      onClose={() => setManual(null)}
      onBuilt={() => {
        setManual(null);
        done(manual.folder);
      }}
    />
  );

  return {
    folder,
    url: prepUrl(folder),
    filePath: `${folder}/${PREP_FILE}`,
    readyAt,
    busy: Boolean(busy[folder]),
    error: errors[folder] ?? null,
    generate,
    reveal: () => api("/api/open", { method: "POST", json: { folder, file: PREP_FILE } }).catch(() => {}),
    dialog,
  };
}

/** Compact Interview Prep control (Applied Radar "Interviewing" rows). */
export function InterviewPrepButton({ folder, company, prepAt, onChanged, size = "md", showFile = true }: {
  folder: string;
  company: string;
  prepAt: string | null; // interview_prep.html's generation time; null = not generated yet
  onChanged: () => void;
  size?: "md" | "sm";
  showFile?: boolean; // the "<Company>/interview_prep.html · time" indicator (hidden in compact table rows)
}) {
  const prep = useInterviewPrep({ folder, company, prepAt, onChanged });
  const { readyAt, busy } = prep;

  return (
    <>
      {readyAt ? (
        <span className="inline-flex items-center gap-1.5">
          <LinkButton href={prep.url} target="_blank" rel="noopener" size={size} title={`Open ${prep.filePath} in a new tab (no AI call)`}>
            Open Interview Prep ↗
          </LinkButton>
          <Button variant="ghost" size="sm" onClick={() => prep.generate()} disabled={busy} aria-label="Regenerate Interview Prep" title="Regenerate Interview Prep (overwrites the existing file)">
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? "Regenerating…" : "Regenerate 🔄"}
          </Button>
          {showFile && (
            <button
              type="button"
              onClick={prep.reveal}
              className="whitespace-nowrap text-xs text-slate-400 hover:text-sky-700 hover:underline"
              title={`${prep.filePath}, generated ${new Date(readyAt).toLocaleString()}. Click to show it in Finder.`}
            >
              {PREP_FILE} · {stamp(readyAt)}
            </button>
          )}
        </span>
      ) : (
        <Button size={size} onClick={() => prep.generate()} disabled={busy} title="Build a company-specific interview prep workspace from the CV you sent, your Master CV and the JD">
          {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? "Building prep (1-3 min)…" : "Generate Interview Prep 🎯"}
        </Button>
      )}
      {prep.error && (
        <span className="max-w-md text-xs text-rose-700" role="alert">
          {prep.error}
        </span>
      )}
      {prep.dialog}
    </>
  );
}

/** CV Studio's "🎯 Interview Prep" view: a launch card, a progress state, or the ready workspace card. */
export function InterviewPrepView({ prep, company, lang, onLangChange, focus, onFocusChange }: {
  prep: ReturnType<typeof useInterviewPrep>;
  company: string;
  lang: Lang; // this job's prep language (Settings' prep_language until changed here)
  onLangChange: (l: Lang) => void;
  focus: PrepFocus; // this job's interview stage + interviewer note
  onFocusChange: (f: PrepFocus) => void;
}) {
  const { readyAt, busy } = prep;
  const run = () => prep.generate({ lang, focus });
  const langPicker = <LangSelect value={lang} onChange={onLangChange} label="Interview Prep language" title={`Interview Prep language: ${langName(lang)} (independent of the CV language)`} />;
  return (
    <div className="flex h-full items-start justify-center overflow-y-auto p-6">
      <div className="w-full max-w-xl rounded-xl bg-white p-8 text-center ring-1 ring-slate-200">
        {busy ? (
          <div className="space-y-4" role="status" aria-live="polite">
            <Loader2 className="mx-auto size-8 animate-spin text-indigo-600" />
            <div>
              <p className="text-base font-semibold text-slate-900">{readyAt ? "Rebuilding" : "Building"} your interview prep for {company}</p>
              <p className="mt-1 text-sm text-slate-500">This usually takes 1 to 3 minutes. You can keep working in the other views; it opens in a new tab when ready.</p>
            </div>
            <div className="mx-auto h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-slate-100">
              <div className="h-full w-1/3 animate-pulse rounded-full bg-indigo-500" />
            </div>
          </div>
        ) : readyAt ? (
          <div className="space-y-5">
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                <span className="size-2 rounded-full bg-emerald-500" /> Ready
              </p>
              <p className="text-lg font-semibold text-slate-900">Interview prep for {company}</p>
              <p className="text-sm text-slate-500">Stories, likely questions and a readiness checklist, aligned with the CV you sent.</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <a
                href={prep.url}
                target="_blank"
                rel="noopener"
                title={`Open ${prep.filePath} in a new tab (no AI call)`}
                className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Open Interactive Workspace ↗
              </a>
              <HudButton folder={prep.folder} />
            </div>
            <FocusPicker focus={focus} onChange={onFocusChange} hint="Used the next time you regenerate." />
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
              <span className="font-mono" title={new Date(readyAt).toLocaleString()}>
                {prep.filePath} · {stamp(readyAt)}
              </span>
              <Button variant="ghost" size="sm" onClick={prep.reveal} title="Show the file in Finder">
                <FolderOpen className="size-3.5" /> Reveal in Finder
              </Button>
              {langPicker}
              <Button variant="ghost" size="sm" onClick={run} aria-label="Regenerate Interview Prep" title="Regenerate Interview Prep (overwrites the existing file)">
                <RefreshCw className="size-3.5" /> Regenerate
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-3xl" aria-hidden>
              🎯
            </p>
            <div>
              <p className="text-lg font-semibold text-slate-900">Prepare for your {company} interview</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
                Builds an interactive workspace from the CV you sent, your Master CV and the job description: stories, likely questions, gaps to address and a
                readiness checklist. One AI request.
              </p>
            </div>
            <FocusPicker focus={focus} onChange={onFocusChange} />
            <div className="flex items-center justify-center gap-2">
            {langPicker}
            <button
              type="button"
              onClick={run}
              className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
            >
              Generate Interview Prep 🎯
            </button>
            </div>
          </div>
        )}
        {prep.error && (
          <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-left text-sm text-rose-700" role="alert">
            {prep.error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Interview focus: four preset rounds as pills (click again to clear = the general brief) plus an optional note about
 * the interviewer. Both feed the AI prompt (and the Manual-mode prompt).
 */
function FocusPicker({ focus, onChange, hint }: { focus: PrepFocus; onChange: (f: PrepFocus) => void; hint?: string }) {
  const selected = INTERVIEW_STAGES.find((s) => s.id === focus.stage);
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-left ring-1 ring-slate-200">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500" id="focus-label">
          Interview focus
        </p>
        <p className="text-[11px] text-slate-400">{hint ?? "Optional"}</p>
      </div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="focus-label">
        {INTERVIEW_STAGES.map((st) => {
          const on = focus.stage === st.id;
          return (
            <button
              key={st.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={st.blurb}
              onClick={() => onChange({ ...focus, stage: on ? null : st.id })}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${
                on ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-300 hover:bg-indigo-50 hover:text-indigo-700"
              }`}
            >
              {st.label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">{selected ? selected.blurb : "No round picked: a general brief covering the recruiter screen and the hiring manager."}</p>
      <input
        value={focus.note}
        onChange={(e) => onChange({ ...focus, note: e.target.value })}
        maxLength={INTERVIEWER_NOTE_MAX}
        placeholder="Interviewer / focus note (optional), e.g. “VP R&D — focus on AI evaluation” or “Rom — Co-founder”"
        aria-label="Interviewer or focus note"
        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-400"
      />
    </div>
  );
}

/** InterviewHUD's explanation, shown under the button and as its tooltip. */
const HUD_ABOUT =
  "InterviewHUD is a discreet floating teleprompter for Zoom / Meet interviews: it is completely hidden from screen sharing and shows only your memory anchors, live.";
const HUD_REQUIRES = "Mac (macOS) only. Requires the InterviewHUD.app companion installed on this Mac.";

const isMac = () => typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent) && navigator.maxTouchPoints < 2; // not iPad

/**
 * "Open in InterviewHUD (Mac)": hands this company's prep page to the InterviewHUD menu-bar app through its
 * interviewhud://open?path=… link. CV Studio hosted remotely (no access to this Mac's disk): downloads the file instead.
 */
function HudButton({ folder }: { folder: string }) {
  const [note, setNote] = useState<{ text: string; path?: string } | null>(null);
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(isMac()), []);

  async function openInHud() {
    setNote(null);
    try {
      const r = await api<{ local: boolean; path?: string; link?: string }>(`/api/cv/interview-prep/hud?folder=${encodeURIComponent(folder)}`);
      if (r.local && r.link) {
        window.location.href = r.link; // the browser may ask once to allow opening InterviewHUD
        setNote({ text: "Sent to InterviewHUD. It loads the prep in Pill Mode (⌥Space expands). Nothing happened? Install InterviewHUD.app in Applications, or load this file from its 📁 button:", path: r.path });
      } else {
        window.location.href = `${prepUrl(folder)}&download=1`;
        setNote({ text: "CV Studio is running online, so it can't reach your Mac's disk. The prep file is downloading: drag it onto the HUD, or load it from the HUD's 📁 button." });
      }
    } catch (e) {
      setNote({ text: (e as Error).message });
    }
  }

  return (
    <>
      <Button onClick={openInHud} disabled={!mac} className="h-10" title={`${HUD_ABOUT} ${mac ? HUD_REQUIRES : "Not available on this device: InterviewHUD runs on macOS only."}`}>
        <MonitorSmartphone className="size-4" /> Open in InterviewHUD (Mac)
      </Button>
      <p className="basis-full text-xs leading-relaxed text-slate-500">
        <Info className="mr-1 inline size-3.5 -translate-y-px text-slate-400" />
        {HUD_ABOUT} <span className="font-medium text-slate-600">{HUD_REQUIRES}</span> On Windows or the web, use the interactive workspace instead.
      </p>
      {note && (
        <p className="basis-full rounded-lg bg-slate-50 px-3 py-2 text-left text-xs text-slate-600 ring-1 ring-slate-200" role="status">
          {note.text}
          {note.path && (
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(note.path!)}
              className="mt-1 block max-w-full truncate font-mono text-[11px] text-sky-700 hover:underline"
              title="Copy the path"
            >
              {note.path} 📋
            </button>
          )}
        </p>
      )}
    </>
  );
}

function ManualPrepDialog({ folder, company, prompt, lang, stage, onClose, onBuilt }: {
  folder: string;
  company: string;
  prompt: string;
  lang?: Lang;
  stage?: InterviewStage;
  onClose: () => void;
  onBuilt: () => void;
}) {
  const [reply, setReply] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; problems?: string[] } | null>(null);

  async function build() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/cv/interview-prep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderName: folder, company, manualJson: reply, lang, interviewStage: stage }),
      });
      const d = await res.json();
      if (!res.ok) throw Object.assign(new Error(d.error ?? res.statusText), { problems: d.problems as string[] | undefined });
      onBuilt();
    } catch (e) {
      setError({ text: (e as Error).message, problems: (e as { problems?: string[] }).problems });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={`Interview Prep for ${company}`}>
      <div className="w-full max-w-2xl space-y-3 rounded-xl bg-white p-5 text-left shadow-xl ring-1 ring-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-900">Interview Prep 🎯 · {company} · Manual AI mode</h3>
            <p className="mt-0.5 text-sm text-slate-500">No AI provider is connected, so build it with any AI chat (ChatGPT, Claude, Gemini).</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>Copy the prompt. It includes the CV you sent, your Master CV, your rules and the job description.</li>
          <li>Paste it into a new AI chat and send it.</li>
          <li>Paste the AI&apos;s whole reply below, then build.</li>
        </ol>
        <Button
          onClick={() =>
            navigator.clipboard.writeText(prompt).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 4000);
            })
          }
        >
          {copied ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copied ? "Copied! ✓" : "Copy Interview Prep Prompt 📋"}
        </Button>
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Paste the AI's reply here (the JSON inside <json>…</json>)"
          className="h-48 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs outline-none focus:border-sky-400 focus:bg-white"
        />
        {error && (
          <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error.problems?.length ? (
              <>
                <p>The AI&apos;s JSON needs fixes. Send these back to the same chat, then paste the new reply:</p>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {error.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </>
            ) : (
              error.text
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={build} disabled={busy || !reply.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} Build Interview Prep 🎯
          </Button>
        </div>
      </div>
    </div>
  );
}
