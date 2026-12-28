"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Link2, Loader2, PenLine, Plus, Sparkles, X } from "lucide-react";
import { Button } from "./ui";

type Cooldown = { name: string; lastApplied: string; daysAgo: number };
type Scraped = { url: string; company: string; title: string; description: string; source: string; complete: boolean };
const EMPTY = { company: "", title: "", url: "", jdText: "" };
type Mode = "link" | "manual";

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-indigo-400 focus:bg-white";

/**
 * "+ Add Job": Import from Link 🔗 (fetch the posting, review the extracted fields) or Add Manually ✍️.
 * Saves through /api/candidates/manual (same 180-day cooldown check), pinning the job as #1 in Daily Triage,
 * optionally generating its CV right away (which moves it to CV Studio).
 */
/** `openSignal`: bump it to open the panel in link mode from outside (e.g. the empty Daily Triage CTA). */
export function AddJobPanel({ onAdded, openSignal = 0 }: { onAdded: (id: string, thenGenerate: boolean) => Promise<unknown>; openSignal?: number }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("link");
  useEffect(() => {
    if (!openSignal) return;
    setOpen(true);
    setMode("link");
  }, [openSignal]);
  const [linkUrl, setLinkUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetched, setFetched] = useState<{ source: string; complete: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState<"triage" | "generate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<(Cooldown & { thenGenerate: boolean }) | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const jdRef = useRef<HTMLTextAreaElement>(null);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (k === "company") setCooldown(null); // the warning was for the old name
  };
  // Link mode shows the editable fields once a fetch has run (successfully or not).
  const showFields = mode === "manual" || fetched !== null;
  const canSubmit = Boolean(form.company.trim() && (form.url.trim() || form.jdText.trim()) && !busy);

  function reset() {
    setForm(EMPTY);
    setLinkUrl("");
    setFetched(null);
    setNotice(null);
    setError(null);
    setCooldown(null);
  }
  function close() {
    setOpen(false);
    reset();
  }

  async function fetchDetails() {
    const url = linkUrl.trim();
    if (!url) return;
    setFetching(true);
    setNotice(null);
    setError(null);
    setCooldown(null);
    try {
      const res = await fetch("/api/jobs/scrape-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
      const d = (await res.json().catch(() => ({}))) as Partial<Scraped> & { error?: string };
      if (!res.ok) throw new Error(d.error ?? `${res.status} ${res.statusText}`);
      setForm({ company: d.company ?? "", title: d.title ?? "", url: d.url ?? url, jdText: d.description ?? "" });
      setFetched({ source: d.source ?? "page", complete: Boolean(d.complete) });
      if (!d.complete) {
        setNotice("Couldn't extract full text from this URL — paste the job description below.");
        setTimeout(() => jdRef.current?.focus(), 0);
      }
    } catch (e) {
      // Non-blocking: keep the URL, let the user paste the rest.
      setForm((f) => ({ ...f, url }));
      setFetched({ source: "none", complete: false });
      setNotice(`Couldn't extract full text from this URL — paste the job description below. (${(e as Error).message})`);
      setTimeout(() => jdRef.current?.focus(), 0);
    } finally {
      setFetching(false);
    }
  }

  // Imported from a link, and the text in the box is short or has no requirements / responsibilities section.
  const partialJd = fetched !== null && (form.jdText.trim().length < 500 || !/requirements?|responsibilit|qualifications?|what you('|’)?ll (do|bring)|you will|about you/i.test(form.jdText));

  async function submit(thenGenerate: boolean, override = false) {
    if (!canSubmit) return;
    setBusy(thenGenerate ? "generate" : "triage");
    setError(null);
    try {
      const res = await fetch("/api/candidates/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, override }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.cooldown) {
        setCooldown({ ...data.cooldown, thenGenerate });
        return;
      }
      if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
      const label = `${form.company.trim()} — ${data.title}`;
      close();
      await onAdded(data.id, thenGenerate);
      if (!thenGenerate) {
        setAdded(label);
        setTimeout(() => setAdded(null), 6000);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <div className="flex items-center gap-3">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <Plus className="size-4" /> Add Job
        </Button>
        {added && <span className="text-sm text-emerald-700">Added {added} as #1.</span>}
      </div>
    );
  }

  const tab = (m: Mode, label: string, Icon: typeof Link2) => (
    <button
      type="button"
      onClick={() => {
        setMode(m);
        setNotice(null);
        setError(null);
      }}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${
        mode === m ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900"
      }`}
    >
      <Icon className="size-4" /> {label}
    </button>
  );

  return (
    <div className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-indigo-200">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {tab("link", "Import from Link 🔗", Link2)}
          {tab("manual", "Add Manually ✍️", PenLine)}
        </div>
        <button type="button" onClick={close} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>

      {mode === "link" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchDetails();
          }}
          className="flex gap-2"
        >
          <input
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            type="url"
            autoFocus
            placeholder="Paste a job posting link (LinkedIn, Greenhouse, Lever, Comeet, Ashby, Workable, a careers page…)"
            className={inputCls}
          />
          <Button type="submit" variant="primary" disabled={fetching || !linkUrl.trim()}>
            {fetching ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
            {fetching ? "Fetching…" : "Fetch Details"}
          </Button>
        </form>
      )}

      {notice && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {notice}
        </p>
      )}
      {partialJd && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> ⚠️ Only a partial description was extracted from this link — please paste the full JD text below before generating a CV.
        </p>
      )}
      {fetched?.complete && !partialJd && <p className="text-xs text-emerald-700">✓ Fetched the full posting. Check the details below, then add it.</p>}

      {showFields && (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Company name *</span>
              <input value={form.company} onChange={set("company")} required autoFocus={mode === "manual"} className={inputCls} placeholder="e.g. Sympera AI" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Role title</span>
              <input value={form.title} onChange={set("title")} className={inputCls} placeholder="Auto-detected if blank" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Job URL</span>
              <input value={form.url} onChange={set("url")} type="url" className={inputCls} placeholder="https://…" />
            </label>
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-slate-700">Job description</span>
            <textarea
              ref={jdRef}
              value={form.jdText}
              onChange={set("jdText")}
              rows={8}
              className={`${inputCls} font-mono text-xs`}
              placeholder={mode === "manual" ? "Paste the JD here. Optional when a URL is given (it will be fetched)." : "Paste the job description here."}
            />
          </label>

          {cooldown && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="flex-1">
                You applied to <b>{cooldown.name}</b> {cooldown.daysAgo} days ago ({cooldown.lastApplied}), inside the 180-day cooldown.
              </span>
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => submit(cooldown.thenGenerate, true)}>
                Add anyway
              </Button>
            </div>
          )}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" disabled={!canSubmit || Boolean(cooldown)} onClick={() => submit(false)}>
              {busy === "triage" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {busy === "triage" ? (form.url && !form.jdText ? "Fetching job page…" : "Adding…") : "Add to Daily Triage"}
            </Button>
            <Button type="button" variant="primary" disabled={!canSubmit || Boolean(cooldown)} onClick={() => submit(true)} title="Add it and tailor the CV now (it moves to CV Studio)">
              {busy === "generate" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {busy === "generate" ? "Adding…" : "Add & Generate CV ✨"}
            </Button>
            <span className="text-xs text-slate-500">Company plus a URL or JD text is required.</span>
          </div>
        </>
      )}
    </div>
  );
}
