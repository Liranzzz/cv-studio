"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Copy, Loader2, Mail, MessageSquare, RefreshCw, Save, Sparkles } from "lucide-react";
import { DOC_META, docStats, docWarnings, type DocKind } from "@/lib/docs";
import { Badge, Button, api } from "./ui";

/**
 * Optional application document for one company folder: the cover letter (Cover_Letter.md, CLAUDE.md §6) or the
 * personal outreach note (Personal_Note.md, §7). Never generated unless asked; legacy .txt files are shown read-through.
 * `version` changes after a (re)generation elsewhere so the panel reloads.
 */
export function DocPanel({ kind, folder, cvFile, version = 0, lang, onExistsChange }: {
  kind: DocKind;
  lang?: string; // CV Studio's chosen language for new drafts (the server falls back to Settings' cv_language)
  folder: string;
  cvFile: string;
  version?: number;
  onExistsChange?: (exists: boolean) => void; // e.g. CV Studio's "generated" count badge
}) {
  const meta = DOC_META[kind];
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState<"load" | "generate" | "save" | null>("load");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setBusy("load");
    setMessage(null);
    api<{ exists: boolean; text: string; file: string | null }>(`/api/docs?kind=${kind}&folder=${encodeURIComponent(folder)}`)
      .then((d) => {
        if (cancelled) return;
        setText(d.text);
        setSaved(d.text);
        setFile(d.file);
        setOpen(d.exists);
      })
      .catch((e) => !cancelled && setMessage({ tone: "error", text: (e as Error).message }))
      .finally(() => !cancelled && setBusy(null));
    return () => {
      cancelled = true;
    };
  }, [folder, kind, version]);

  const exists = saved.length > 0;
  useEffect(() => {
    if (busy !== "load") onExistsChange?.(exists);
  }, [exists, busy, onExistsChange]);
  const dirty = text !== saved;
  const stats = text ? docStats(kind, text) : null;
  const warnings = text ? docWarnings(kind, text) : [];
  const Icon = kind === "cover" ? Mail : MessageSquare;

  async function generate() {
    if (dirty && !window.confirm(`Regenerating replaces your unsaved edits to the ${meta.label.toLowerCase()}. Continue?`)) return;
    setOpen(true);
    setBusy("generate");
    setMessage(null);
    try {
      const d = await api<{ text: string; file: string }>("/api/docs", { method: "POST", json: { folder, kind, cvFile, lang } });
      setText(d.text);
      setSaved(d.text);
      setFile(d.file);
      setMessage({ tone: "ok", text: `${meta.label} generated and saved to ${d.file}.` });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setMessage(null);
    try {
      const d = await api<{ file: string }>("/api/docs", { method: "PUT", json: { folder, kind, text } });
      setSaved(text);
      setFile(d.file);
      setMessage({ tone: "ok", text: `Saved to ${d.file}.` });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl bg-white ring-1 ring-slate-200">
      <div className="flex items-center gap-2 p-3">
        <button onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={meta.purpose}>
          <Icon className="size-4 shrink-0 text-slate-400" />
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{meta.label}</span>
          {exists ? <Badge tone="sky">{file}</Badge> : <span className="text-xs text-slate-400">{busy === "load" ? "…" : "not generated"}</span>}
          {dirty && <span className="text-xs text-amber-600">· unsaved</span>}
          <ChevronDown className={`ml-auto size-4 shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
        </button>
        {exists && (
          <Button onClick={() => navigator.clipboard.writeText(text).then(() => setMessage({ tone: "ok", text: "Copied to the clipboard." }))}>
            <Copy className="size-4" /> Copy Text 📋
          </Button>
        )}
        <Button variant={exists ? "ghost" : "secondary"} onClick={generate} disabled={busy !== null} title={meta.purpose}>
          {busy === "generate" ? <Loader2 className="size-4 animate-spin" /> : exists ? <RefreshCw className="size-4" /> : <Sparkles className="size-4" />}
          {busy === "generate" ? "Writing…" : exists ? "Regenerate" : meta.generateLabel}
        </Button>
      </div>

      {open && (
        <div className="space-y-2 border-t border-slate-100 p-3">
          {busy === "generate" && !text ? (
            <div className="flex h-28 items-center justify-center text-sm text-slate-500">
              <Loader2 className="mr-2 size-4 animate-spin" /> Claude is writing (about a minute)…
            </div>
          ) : (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`No ${meta.label.toLowerCase()} yet. ${meta.purpose}`}
              spellCheck
              className={`${kind === "cover" ? "h-56" : "h-28"} w-full resize-y rounded-lg border border-slate-200 p-3 text-sm leading-relaxed text-slate-800 outline-none focus:border-sky-400`}
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            {stats && <Badge tone={stats.ok ? "emerald" : "amber"}>{stats.label}</Badge>}
            {warnings.map((w) => (
              <Badge key={w} tone="rose">
                {w}
              </Badge>
            ))}
            <Button className="ml-auto" variant="primary" onClick={save} disabled={busy !== null || !dirty}>
              {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
            </Button>
          </div>
        </div>
      )}
      {message && (
        <p className={`mx-3 mb-3 rounded-lg px-3 py-2 text-sm ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{message.text}</p>
      )}
    </div>
  );
}

/** The two unchecked-by-default options shown next to Approve / Regenerate. */
export type ExtraOptions = { coverLetter: boolean; outreachNote: boolean };
const SHORT_LABEL: Record<DocKind, string> = { cover: "Cover Letter", note: "Outreach Note" };
export const NO_EXTRAS: ExtraOptions = { coverLetter: false, outreachNote: false };

/** `compact`: short labels without the "Generate" prefix, stacked (CV Studio's Actions menu). */
export function ExtrasCheckboxes({ value, onChange, compact = false }: { value: ExtraOptions; onChange: (v: ExtraOptions) => void; compact?: boolean }) {
  const items: [keyof ExtraOptions, DocKind][] = [
    ["coverLetter", "cover"],
    ["outreachNote", "note"],
  ];
  return (
    <div className={compact ? "flex flex-col gap-1 text-sm text-slate-700" : "flex flex-wrap items-center gap-4 text-sm text-slate-600"}>
      {!compact && <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">With the CV, also:</span>}
      {items.map(([key, kind]) => (
        <label key={key} className={`flex cursor-pointer items-center gap-2 whitespace-nowrap ${compact ? "rounded-md px-2 py-1.5 hover:bg-slate-50" : ""}`} title={DOC_META[kind].purpose}>
          <input type="checkbox" checked={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} className="size-4 accent-sky-700" />
          {compact ? SHORT_LABEL[kind] : DOC_META[kind].checkbox}
        </label>
      ))}
    </div>
  );
}
