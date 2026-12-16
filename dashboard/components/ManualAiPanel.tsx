"use client";

import { useState } from "react";
import { Check, ClipboardCopy, Loader2, Sparkles, X } from "lucide-react";
import { cvCheckNote, type CvCheck } from "@/lib/types";
import { Button, api } from "./ui";

/**
 * Manual (copy-paste) AI mode in CV Studio: copy the full tailoring prompt into any free AI chat,
 * paste the reply back, and the CV is saved, checked and rendered to PDF. No API key needed.
 */
export function ManualAiPanel({ folder, cvFile, lang, onDone, onClose }: {
  folder: string;
  cvFile: string;
  lang?: string; // CV Studio's chosen CV language (the server falls back to Settings' default)
  onDone: (result: { cvFile: string; pages: number | null; validation: CvCheck | null }) => void;
  onClose?: () => void;
}) {
  const [reply, setReply] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<"copy" | "submit" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function copyPrompt() {
    setBusy("copy");
    setError(null);
    try {
      const { prompt } = await api<{ prompt: string }>(`/api/cv/manual?folder=${encodeURIComponent(folder)}&cvFile=${encodeURIComponent(cvFile)}${lang ? `&lang=${lang}` : ""}`);
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    setBusy("submit");
    setError(null);
    try {
      const res = await api<{ cvFile: string; pages: number | null; validation: CvCheck | null }>("/api/cv/manual", { method: "POST", json: { folder, cvFile, text: reply, lang } });
      setReply("");
      onDone(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <p className="text-sm font-semibold text-amber-950">Manual AI Mode (Free)</p>
          <p className="mt-0.5 text-xs text-amber-900/80">
            No API key needed. <b>1.</b> Copy the prompt (your Master CV, rules and this job). <b>2.</b> Paste it into any AI chat, such as ChatGPT, Claude or Gemini.{" "}
            <b>3.</b> Paste the full reply below. CV Studio checks it against your Master CV and renders the PDF.
          </p>
        </div>
        {onClose && (
          <button onClick={onClose} className="text-amber-700/60 hover:text-amber-900" aria-label="Close manual mode">
            <X className="size-4" />
          </button>
        )}
      </div>
      <Button variant="primary" onClick={copyPrompt} disabled={busy !== null}>
        {busy === "copy" ? <Loader2 className="size-4 animate-spin" /> : copied ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />}
        {copied ? "Copied! Paste it into your AI chat" : "Copy Full Tailoring Prompt 📋"}
      </Button>
      <textarea
        value={reply}
        onChange={(e) => setReply(e.target.value)}
        placeholder="Paste the AI's complete reply here (with or without the <cv> tags)…"
        spellCheck={false}
        className="h-40 w-full resize-y rounded-lg border border-amber-200 bg-white p-3 font-mono text-[12px] text-slate-800 outline-none focus:border-amber-400"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={submit} disabled={busy !== null || reply.trim().length < 200}>
          {busy === "submit" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Paste AI Response &amp; Render PDF ✨
        </Button>
        {error && <span className="text-sm text-rose-700">{error}</span>}
      </div>
    </div>
  );
}

/** Message after a manual submit (mirrors the Regenerate message). */
export const manualDoneNote = (r: { pages: number | null; validation: CvCheck | null }) =>
  `Saved the pasted CV and rendered the PDF${r.pages ? ` (${r.pages} pages)` : ""}.${cvCheckNote(r.validation ?? undefined)}`;
