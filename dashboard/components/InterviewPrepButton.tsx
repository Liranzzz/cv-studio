"use client";

import { useState } from "react";
import { Check, ClipboardCopy, Loader2, X } from "lucide-react";
import { Button, LinkButton, api } from "./ui";

type Result = { ok?: boolean; manual?: boolean; prompt?: string; warnings?: string[] };

const prepUrl = (folder: string) => `/api/cv/interview-prep?folder=${encodeURIComponent(folder)}`;

/** "Dec 13, 16:52": when the prep file was generated. */
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Interview Prep for one company folder (CV Studio's Interview group, Applied Radar "Interviewing" rows).
 * - Not generated yet: one button, "Generate Interview Prep 🎯" (AI provider, or the Manual copy-paste dialog).
 * - Already generated: "Open Interview Prep ↗" is a plain link (no AI call, never overwrites), plus a separate
 *   confirmed "Regenerate 🔄", and the file location + time (click to reveal it in Finder).
 */
export function InterviewPrepButton({ folder, company, prepAt, onChanged, size = "md", showFile = true }: {
  folder: string;
  company: string;
  prepAt: string | null; // interview_prep.html's generation time; null = not generated yet
  onChanged: () => void;
  size?: "md" | "sm";
  showFile?: boolean; // the "<Company>/interview_prep.html · time" indicator (hidden in compact table rows)
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null); // the prompt, while the copy-paste dialog is open
  // Flips to "ready" the moment a build succeeds, before the folder list reloads.
  const [builtAt, setBuiltAt] = useState<string | null>(null);
  const readyAt = builtAt && (!prepAt || builtAt > prepAt) ? builtAt : prepAt;
  const filePath = `${folder}/interview_prep.html`;

  const done = () => {
    setBuiltAt(new Date().toISOString());
    onChanged();
    // Opened after an await, so a strict popup blocker may stop it; the button has already switched to "Open" anyway.
    window.open(prepUrl(folder), "_blank", "noopener");
  };

  async function generate() {
    if (readyAt && !confirm("Regenerate Interview Prep? This will overwrite the existing file.")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<Result>("/api/cv/interview-prep", { method: "POST", json: { folderName: folder, company } });
      if (res.manual && res.prompt) setManual(res.prompt);
      else done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {readyAt ? (
        <span className="inline-flex items-center gap-1.5">
          <LinkButton href={prepUrl(folder)} target="_blank" rel="noopener" size={size} title={`Open ${filePath} in a new tab (no AI call)`}>
            Open Interview Prep ↗
          </LinkButton>
          <Button variant="ghost" size="sm" onClick={generate} disabled={busy} aria-label="Regenerate Interview Prep" title="Regenerate Interview Prep (overwrites the existing file)">
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? "Regenerating…" : "Regenerate 🔄"}
          </Button>
          {showFile && (
            <button
              type="button"
              onClick={() => api("/api/open", { method: "POST", json: { folder, file: "interview_prep.html" } }).catch(() => {})}
              className="whitespace-nowrap text-xs text-slate-400 hover:text-sky-700 hover:underline"
              title={`${filePath}, generated ${new Date(readyAt).toLocaleString()}. Click to show it in Finder.`}
            >
              interview_prep.html · {stamp(readyAt)}
            </button>
          )}
        </span>
      ) : (
        <Button size={size} onClick={generate} disabled={busy} title="Build a company-specific interview prep workspace from the CV you sent, your Master CV and the JD">
          {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? "Building prep (1-3 min)…" : "Generate Interview Prep 🎯"}
        </Button>
      )}
      {error && (
        <span className="max-w-md text-xs text-rose-700" role="alert">
          {error}
        </span>
      )}
      {manual !== null && (
        <ManualPrepDialog
          folder={folder}
          company={company}
          prompt={manual}
          onClose={() => setManual(null)}
          onBuilt={() => {
            setManual(null);
            done();
          }}
        />
      )}
    </>
  );
}

function ManualPrepDialog({ folder, company, prompt, onClose, onBuilt }: { folder: string; company: string; prompt: string; onClose: () => void; onBuilt: () => void }) {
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
        body: JSON.stringify({ folderName: folder, company, manualJson: reply }),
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
