"use client";

import { useState, type FormEvent } from "react";
import { AlertTriangle, Loader2, Plus, X } from "lucide-react";
import { Button } from "./ui";

type Cooldown = { name: string; lastApplied: string; daysAgo: number };
const EMPTY = { company: "", title: "", url: "", jdText: "" };

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-sky-400 focus:bg-white";

/** "+ Add Job Manually": posts to /api/candidates/manual, which pins the job as #1 in Daily Triage. */
export function AddJobPanel({ onAdded }: { onAdded: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<Cooldown | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (k === "company") setCooldown(null); // the warning was for the old name
  };
  const canSubmit = form.company.trim() && (form.url.trim() || form.jdText.trim()) && !busy;

  function close() {
    setOpen(false);
    setForm(EMPTY);
    setError(null);
    setCooldown(null);
  }

  async function submit(e?: FormEvent, override = false) {
    e?.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/candidates/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, override }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.cooldown) {
        setCooldown(data.cooldown);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
      await onAdded();
      setAdded(`${form.company.trim()} — ${data.title}`);
      setTimeout(() => setAdded(null), 6000);
      close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="flex items-center gap-3">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <Plus className="size-4" /> Add Job Manually
        </Button>
        {added && <span className="text-sm text-emerald-700">Added {added} as #1.</span>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-sky-200">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-900">Add a job manually</h2>
        <button type="button" onClick={close} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700">Company name *</span>
          <input value={form.company} onChange={set("company")} required autoFocus className={inputCls} placeholder="e.g. Sympera AI" />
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
        <span className="font-medium text-slate-700">Job description text</span>
        <textarea
          value={form.jdText}
          onChange={set("jdText")}
          rows={6}
          className={`${inputCls} font-mono text-xs`}
          placeholder="Paste the JD here if the page is behind a login wall. Optional when a URL is given."
        />
      </label>

      {cooldown && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            You applied to <b>{cooldown.name}</b> {cooldown.daysAgo} days ago ({cooldown.lastApplied}), inside the 180-day cooldown.
          </span>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => submit(undefined, true)}>
            Add anyway
          </Button>
        </div>
      )}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={!canSubmit || Boolean(cooldown)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {busy ? (form.url && !form.jdText ? "Fetching job page…" : "Adding…") : "Add to Daily Triage"}
        </Button>
        <span className="text-xs text-slate-500">Company plus a URL or JD text is required.</span>
      </div>
    </form>
  );
}
