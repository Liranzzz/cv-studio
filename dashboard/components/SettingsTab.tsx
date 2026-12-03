"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Copy, Download, FlaskConical, Loader2, Plus, Save, Trash2, Upload } from "lucide-react";
import { Badge, Button, api } from "./ui";
import { SetupChecklist, type Onboarding } from "./SetupChecklist";

// ---------- types mirrored from /api/settings ----------
type JobSource = { id: string; type: string; name?: string; url?: string; slug?: string; uid?: string; collection_id?: string; enabled: boolean; builtin?: boolean; kind?: "builtin" | "custom" | "harvested" };
type Config = {
  full_name: string;
  email: string;
  phone: string;
  linkedin_url: string;
  target_roles: string[];
  negative_keywords: string[];
  excluded_companies: string[];
  years_experience: number | null;
  email_provider: "gmail_oauth" | "imap";
  email_label: string;
  telemetry_enabled: boolean;
  feedback_repo_url: string;
  pdf: { font: string; font_size_pt: number; word_min: number; word_max: number };
  tailoring: { pillars: string; forbidden_strings: string[]; custom_instructions: string; cover_letter_examples: string; outreach_examples: string };
};
type Settings = {
  config: Config;
  ai: { provider: string; label: string; model: string; baseURL: string; hasKey: boolean; maskedKey: string; providers: AiProviderOption[]; claudeCliInstalled: boolean };
  email: { enabled: boolean; provider: "gmail_oauth" | "imap"; label: string; imap: { host: string; port: string; address: string; hasPassword: boolean } };
  fonts: string[];
  onboarding: Onboarding;
};
type AiProviderOption = { id: string; label: string; kind: "api" | "cli" | "manual"; hasKeyField: boolean; keyOptional: boolean; hasBaseUrl: boolean; defaultBaseUrl: string; keyUrl: string; models: string[] };
type ImportRow = { company: string; date: string; status: string; evidence?: string; existing?: string | null; folderOnly?: string | null; error?: string };

const input = "w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-sky-400 focus:bg-white";
const listToText = (l: string[]) => l.join(", ");
const textToList = (t: string) => t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

// ---------- small building blocks ----------
function Section({ id, title, subtitle, children, defaultOpen = true, right }: { id: string; title: string; subtitle?: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    // Checklist links (#settings-…) open and reveal their section, even when it starts collapsed.
    const reveal = () => {
      if (window.location.hash !== `#${id}`) return;
      setOpen(true);
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [id]);
  return (
    <section id={id} className="scroll-mt-28 rounded-xl bg-white ring-1 ring-slate-200">
      <div className="flex items-center gap-3 px-4 py-3">
        <button onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronDown className={`size-4 shrink-0 text-slate-400 transition ${open ? "" : "-rotate-90"}`} />
          <span className="font-semibold text-slate-900">{title}</span>
          {subtitle && <span className="truncate text-xs text-slate-500">{subtitle}</span>}
        </button>
        {right}
      </div>
      {open && <div className="space-y-3 border-t border-slate-100 p-4">{children}</div>}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

function Msg({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return <p className={`rounded-lg px-3 py-2 text-sm ${m.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{m.text}</p>;
}

function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = useCallback(async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, msg, setMsg, run };
}

// ---------- the tab ----------
export function SettingsTab({ onChanged }: { onChanged: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const load = useCallback(() => api<Settings>("/api/settings").then(setS), []);
  useEffect(() => {
    load();
  }, [load]);

  if (!s) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-slate-500">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading settings…
      </div>
    );
  }
  const refresh = () => {
    load();
    onChanged();
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Checklist onboarding={s.onboarding} telemetry={s.config.telemetry_enabled} onSaved={refresh} />
      <AiSection s={s} onSaved={refresh} />
      <MasterCvSection onSaved={refresh} />
      <ImportSection onImported={refresh} />
      <IdentitySection s={s} onSaved={refresh} />
      <SourcesSection />
      <EmailSection s={s} onSaved={refresh} />
      <PdfAndTailoringSection s={s} onSaved={refresh} />
      <PrivacySection s={s} onSaved={refresh} />
    </div>
  );
}

function Checklist({ onboarding, telemetry, onSaved }: { onboarding: Onboarding; telemetry: boolean; onSaved: () => void }) {
  const [pulse, setPulse] = useState(telemetry);
  return (
    <SetupChecklist onboarding={onboarding} onGo={goToSection}>
      <label className="mt-3 flex items-center gap-2 text-xs text-slate-600" title="Only a random install ID, event names, app version and OS. Never names, emails, CVs, companies or URLs.">
        <input
          type="checkbox"
          checked={pulse}
          onChange={async (e) => {
            setPulse(e.target.checked);
            await api("/api/settings", { method: "PUT", json: { telemetry_enabled: e.target.checked } });
            onSaved();
          }}
          className="size-3.5 accent-indigo-600"
        />
        Share anonymous usage pulse (event counts only — zero personal data)
      </label>
    </SetupChecklist>
  );
}

/** Open a Settings section by id (re-fires even if the hash is already set). */
export function goToSection(id: string) {
  if (window.location.hash === `#${id}`) history.replaceState(null, "", window.location.pathname);
  window.location.hash = id;
}

// ---------- 1. AI provider ----------
function AiSection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [provider, setProvider] = useState(s.ai.provider);
  const [model, setModel] = useState(s.ai.model);
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState(s.ai.baseURL);
  const { busy, msg, run } = useAction();
  const opt = s.ai.providers.find((p) => p.id === provider) ?? s.ai.providers[0];
  const sameProvider = provider === s.ai.provider;
  const savedKey = sameProvider && Boolean(s.ai.maskedKey);
  const isOllama = provider === "ollama";
  const payload = () => ({ provider, model, key, baseURL: opt.hasBaseUrl ? baseURL : undefined });

  // Ollama: models already pulled on this machine ("Refresh Local Models").
  const [local, setLocal] = useState<{ models: string[]; error: string | null; loading: boolean } | null>(null);
  const refreshLocal = useCallback(async (url: string) => {
    setLocal((l) => ({ models: l?.models ?? [], error: null, loading: true }));
    const res = await fetch(`/api/settings/ai?ollama=${encodeURIComponent(url)}`);
    const d = (await res.json().catch(() => ({}))) as { models?: string[]; error?: string };
    setLocal({ models: d.models ?? [], error: res.ok ? null : (d.error ?? "Couldn't reach Ollama."), loading: false });
    if (res.ok && d.models?.length) setModel((m) => (d.models!.includes(m) || d.models!.includes(`${m}:latest`) ? m : d.models![0]));
  }, []);
  useEffect(() => {
    if (isOllama) refreshLocal(baseURL || opt.defaultBaseUrl);
    // Only when switching to Ollama; the URL field has its own Refresh button.
  }, [isOllama]);

  const subtitle =
    s.ai.provider === "manual"
      ? "Manual copy-paste mode (free, no API key)"
      : s.ai.hasKey
        ? `${s.ai.label}${s.ai.model ? ` · ${s.ai.model}` : ""}${s.ai.maskedKey ? ` · key ${s.ai.maskedKey}` : ""}`
        : "Not connected yet. CV generation works in Manual copy-paste mode until you connect one.";

  return (
    <Section id="settings-ai" title="AI Provider (bring your own key, or none)" subtitle={subtitle}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Provider">
          <select
            value={provider}
            onChange={(e) => {
              const next = s.ai.providers.find((p) => p.id === e.target.value)!;
              setProvider(next.id);
              setModel(next.id === s.ai.provider ? s.ai.model : (next.models[0] ?? ""));
              setBaseURL(next.id === s.ai.provider ? s.ai.baseURL : next.defaultBaseUrl);
              setKey("");
              setLocal(null);
            }}
            className={input}
          >
            {s.ai.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>

        {opt.kind === "manual" && (
          <p className="self-end rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
            No AI calls and no key. When you approve a job, CV Studio prepares the folder and gives you one prompt to paste into any free AI chat (ChatGPT, Claude,
            Gemini). Paste the reply back and it&apos;s checked against your Master CV and rendered to PDF. Switch to a provider any time for one-click generation.
          </p>
        )}

        {opt.kind === "cli" && (
          <>
            <Field label="Model" hint="Leave on the default, or pick a Claude Code model alias.">
              <select value={model} onChange={(e) => setModel(e.target.value)} className={input}>
                {opt.models.map((m) => (
                  <option key={m} value={m}>
                    {m || "CLI default"}
                  </option>
                ))}
              </select>
            </Field>
            <p className={`rounded-lg px-3 py-2 text-xs ring-1 md:col-span-2 ${s.ai.claudeCliInstalled ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
              {s.ai.claudeCliInstalled ? "✅ Claude Code CLI found. " : "Claude Code CLI not found. Install it with "}
              {!s.ai.claudeCliInstalled && <code>npm install -g @anthropic-ai/claude-code</code>}
              {!s.ai.claudeCliInstalled && ", then run "}
              {!s.ai.claudeCliInstalled && <code>claude</code>}
              {!s.ai.claudeCliInstalled && " once in Terminal to sign in. "}
              Prompts run through <code>claude -p</code> on this computer and count against your Claude Pro/Max plan&apos;s usage. No API key is needed.
            </p>
          </>
        )}

        {opt.kind === "api" && isOllama && (
          <>
            <Field label="Ollama Server URL">
              <div className="flex gap-2">
                <input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder={opt.defaultBaseUrl} className={input} />
                <Button onClick={() => refreshLocal(baseURL || opt.defaultBaseUrl)} disabled={local?.loading} title="List the models already downloaded in Ollama">
                  {local?.loading ? <Loader2 className="size-4 animate-spin" /> : null} Refresh Local Models 🔄
                </Button>
              </div>
            </Field>
            <Field
              label="Local model"
              hint={
                local?.error
                  ? local.error
                  : local && !local.models.length && !local.loading
                    ? `Ollama is running but has no models yet. Run \`ollama pull ${model || "llama3.2"}\` in Terminal.`
                    : undefined
              }
            >
              {local?.models.length ? (
                <select value={model} onChange={(e) => setModel(e.target.value)} className={input}>
                  {local.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input value={model} onChange={(e) => setModel(e.target.value)} list="models-ollama" placeholder="llama3.2" className={input} />
                  <datalist id="models-ollama">
                    {opt.models.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 ring-1 ring-sky-200 md:col-span-2">
              Runs 100% offline on your machine — no API key needed. Ensure Ollama is running locally.
            </p>
          </>
        )}

        {opt.kind === "api" && !isOllama && (
          <>
            <Field label="Model" hint={opt.models.length ? "Pick a suggestion or type any model name the provider offers." : "The exact model name your endpoint expects."}>
              <input value={model} onChange={(e) => setModel(e.target.value)} list={`models-${provider}`} placeholder={opt.models.length ? "" : "e.g. deepseek-chat"} className={input} />
              <datalist id={`models-${provider}`}>
                {opt.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </Field>
            {opt.hasBaseUrl && (
              <Field label="Base URL" hint="Any OpenAI-compatible API: DeepSeek, Mistral, xAI, Together, LM Studio…">
                <input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder={opt.defaultBaseUrl || "https://api.example.com/v1"} className={input} />
              </Field>
            )}
            {opt.hasKeyField && (
              <Field
                label={opt.keyOptional ? "API key (if the endpoint needs one)" : "API key"}
                hint={savedKey ? `Saved: ${s.ai.maskedKey}. Leave empty to keep it.` : "Stored only in dashboard/.env.local on this computer (git-ignored)."}
              >
                <input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" placeholder={savedKey ? "••••••••" : "Paste your API key"} className={input} />
                {opt.keyUrl && (
                  <a href={opt.keyUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-sky-700 hover:underline">
                    Get a {opt.label.split(" (")[0]} key ↗
                  </a>
                )}
              </Field>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {opt.kind !== "manual" && (
          <Button
            disabled={busy !== null}
            onClick={() =>
              run("test", async () => {
                const r = await api<{ provider: string; model: string; reply: string }>("/api/settings/ai", { method: "POST", json: payload() });
                return `✅ ${opt.label.split(" (")[0]}${r.model ? ` / ${r.model}` : ""} answered "${r.reply}". Click Save to use it.`;
              })
            }
          >
            {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />} Test Connection
          </Button>
        )}
        <Button
          variant="primary"
          disabled={busy !== null}
          onClick={() =>
            run("save", async () => {
              await api("/api/settings/ai", { method: "PUT", json: payload() });
              setKey("");
              onSaved();
              return opt.kind === "manual" ? "Saved: Manual copy-paste mode. No AI calls will be made." : "Saved to dashboard/.env.local.";
            })
          }
        >
          {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
        </Button>
      </div>
      <Msg m={msg} />
    </Section>
  );
}

// ---------- 2. Master CV ----------
function MasterCvSection({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [state, setState] = useState<string>("");
  const [manualPrompt, setManualPrompt] = useState<{ file: string; prompt: string } | null>(null); // no AI provider: copy-paste conversion
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, msg, run } = useAction();
  useEffect(() => {
    api<{ text: string; exists: boolean; state: string }>("/api/master-cv").then((d) => {
      setText(d.text);
      setSaved(d.exists ? d.text : "");
      setState(d.state);
    });
  }, []);
  const dirty = text !== saved;
  return (
    <Section
      id="settings-master-cv"
      title="Master CV"
      subtitle={state === "ok" ? "Your knowledge bank: every role, bullet and metric. The generator only selects from it." : "Not set up yet: upload your current CV to start."}
      defaultOpen={state !== "ok"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.txt,.md"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            run("upload", async () => {
              const form = new FormData();
              form.append("file", file);
              const res = await fetch("/api/master-cv", { method: "POST", body: form });
              const d = await res.json();
              if (!res.ok) throw new Error(d.error ?? res.statusText);
              if (d.manual) {
                setManualPrompt({ file: file.name, prompt: d.prompt });
                return `Read ${file.name}. No AI provider is connected, so convert it with any free AI chat (steps above the editor).`;
              }
              setManualPrompt(null);
              setText(d.draft);
              const lost: string[] = d.missingNumbers ?? [];
              if (lost.length) throw new Error(`Converted ${file.name} into a draft below, but these numbers from the file are missing from it: ${lost.join(", ")}. Add them back before saving.`);
              return `Converted ${file.name} losslessly into a draft below (all numbers kept). Review it, then Save Master CV.`;
            });
          }}
        />
        <Button onClick={() => fileRef.current?.click()} disabled={busy !== null}>
          {busy === "upload" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          {busy === "upload" ? "Reading & converting…" : "Upload CV (.pdf .docx .txt .md)"}
        </Button>
        <Button
          variant="primary"
          disabled={busy !== null || !dirty}
          onClick={() =>
            run("save", async () => {
              const d = await api<{ state: string }>("/api/master-cv", { method: "PUT", json: { text } });
              setSaved(text);
              setState(d.state);
              onSaved();
              return "Saved Master_CV.md (the previous version was backed up).";
            })
          }
        >
          {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save Master CV
        </Button>
        <Button
          onClick={() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
            a.download = "Master_CV.md";
            a.click();
          }}
          disabled={!text}
        >
          <Download className="size-4" /> Download Master_CV.md
        </Button>
        {dirty && <span className="text-xs text-amber-600">unsaved changes</span>}
      </div>
      <Msg m={msg} />
      {manualPrompt && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-200">
          <p className="font-semibold">Manual AI Mode (Free): convert {manualPrompt.file}</p>
          <p className="text-xs text-amber-900/80">
            <b>1.</b> Copy the prompt (it contains your CV&apos;s text). <b>2.</b> Paste it into any AI chat, such as ChatGPT, Claude or Gemini. <b>3.</b> Replace the editor&apos;s contents
            below with the reply, check that every number survived, then click <b>Save Master CV</b>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              onClick={() =>
                navigator.clipboard.writeText(manualPrompt.prompt).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 4000);
                })
              }
            >
              <Copy className="size-4" /> {copied ? "Copied! Paste it into your AI chat" : "Copy Prompt 📋"}
            </Button>
            <Button variant="ghost" onClick={() => setManualPrompt(null)}>
              Done
            </Button>
          </div>
        </div>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        className="h-[70vh] w-full resize-y rounded-lg border border-slate-200 p-4 font-mono text-[13px] leading-relaxed text-slate-800 outline-none focus:border-sky-400"
      />
    </Section>
  );
}

// ---------- 3. Past applications ----------
function ImportSection({ onImported }: { onImported: () => void }) {
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<(ImportRow & { pick: boolean })[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, msg, run } = useAction();
  const preview = (r: ImportRow[]) => setRows(r.map((x) => ({ ...x, pick: !x.error && !x.existing })));
  const parse = (text: string) =>
    run("parse", async () => {
      const d = await api<{ rows: ImportRow[] }>("/api/import", { method: "POST", json: { mode: "parse", text } });
      preview(d.rows);
      return d.rows.length ? undefined : "No rows found. Use one line per application: Company, YYYY-MM-DD, Status";
    });
  return (
    <Section id="settings-import" title="Past Applications History" subtitle="Seeds the tracker so the 180-day cooldown blocks duplicate applications from day one." defaultOpen={false}>
      <Field label="Quick paste or CSV" hint="One per line: Company, YYYY-MM-DD, Status (Applied / Interviewing / Rejected / Archived). A header row is fine.">
        <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder={"Acme AI, 2026-09-14, Applied\nGlobex, 2026-07-02, Rejected"} className={`${input} font-mono text-xs`} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => parse(paste)} disabled={busy !== null || !paste.trim()}>
          {busy === "parse" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Preview
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) parse(await f.text());
          }}
        />
        <Button onClick={() => fileRef.current?.click()} disabled={busy !== null}>
          <Upload className="size-4" /> Upload CSV
        </Button>
        <Button
          onClick={() =>
            run("scan", async () => {
              const d = await api<{ rows: ImportRow[] }>("/api/import", { method: "POST", json: { mode: "scan", days: 90 } });
              preview(d.rows);
              return d.rows.length ? `Found ${d.rows.length} companies in the last 90 days of mail. Review and import below.` : "No past applications found in the last 90 days.";
            })
          }
          disabled={busy !== null}
          title="Reads sent mail and application emails from the last 90 days (read-only); the AI lists the companies"
        >
          {busy === "scan" ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
          {busy === "scan" ? "Scanning mail (1-2 min)…" : "Scan Inbox History (90 days)"}
        </Button>
      </div>
      <Msg m={msg} />
      {rows.length > 0 && (
        <div className="space-y-2">
          <div className="max-h-80 overflow-y-auto rounded-lg ring-1 ring-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-3 py-2" />
                  <th className="px-3 py-2">Company</th>
                  <th className="px-3 py-2">Applied</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => (
                  <tr key={i} className={r.error || r.existing ? "text-slate-400" : ""}>
                    <td className="px-3 py-1.5">
                      <input type="checkbox" checked={r.pick} disabled={Boolean(r.error)} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, pick: e.target.checked } : x)))} className="size-4 accent-sky-700" />
                    </td>
                    <td className="px-3 py-1.5 font-medium">{r.company}</td>
                    <td className="px-3 py-1.5 tabular-nums">{r.date || "—"}</td>
                    <td className="px-3 py-1.5">{r.status}</td>
                    <td className="px-3 py-1.5 text-xs">{r.error ?? (r.existing ? `already tracked (${r.existing})` : r.folderOnly ? `folder ${r.folderOnly} exists; import adds the application date` : (r.evidence ?? ""))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            variant="primary"
            disabled={busy !== null || !rows.some((r) => r.pick)}
            onClick={() =>
              run("commit", async () => {
                const d = await api<{ created: number; skipped: string[] }>("/api/import", { method: "POST", json: { mode: "commit", rows: rows.filter((r) => r.pick) } });
                setRows([]);
                setPaste("");
                onImported();
                return `Imported ${d.created} applications into the tracker${d.skipped.length ? ` (skipped ${d.skipped.length} already tracked)` : ""}. They now count for the 180-day cooldown.`;
              })
            }
          >
            Import {rows.filter((r) => r.pick).length} selected
          </Button>
        </div>
      )}
    </Section>
  );
}

// ---------- 4. Identity & filters ----------
function IdentitySection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const c = s.config;
  const [f, setF] = useState({
    full_name: c.full_name,
    email: c.email,
    phone: c.phone,
    linkedin_url: c.linkedin_url,
    target_roles: listToText(c.target_roles),
    years_experience: c.years_experience === null ? "" : String(c.years_experience),
    negative_keywords: listToText(c.negative_keywords),
    excluded_companies: listToText(c.excluded_companies),
  });
  const { busy, msg, run } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Section id="settings-identity" title="Identity & Job Filters" subtitle={c.full_name || "Your name, contact details and what roles to look for"} defaultOpen={!c.full_name}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Full name" hint={`CV files are saved as "${f.full_name || "Your Name"} CV <Role>.pdf".`}>
          <input value={f.full_name} onChange={set("full_name")} className={input} />
        </Field>
        <Field label="LinkedIn profile URL" hint="Powers the top-bar LinkedIn 📋 button and the cover letter signature.">
          <input value={f.linkedin_url} onChange={set("linkedin_url")} placeholder="https://www.linkedin.com/in/…" className={input} />
        </Field>
        <Field label="Email (cover letter signature)">
          <input value={f.email} onChange={set("email")} className={input} />
        </Field>
        <Field label="Phone (cover letter signature)">
          <input value={f.phone} onChange={set("phone")} className={input} />
        </Field>
        <Field label="Target role titles" hint="Comma separated; a job title must contain one of these.">
          <textarea value={f.target_roles} onChange={set("target_roles")} rows={2} className={input} />
        </Field>
        <Field label="Years of experience" hint="For your reference; CVs never state total years.">
          <input value={f.years_experience} onChange={set("years_experience")} type="number" min={0} max={50} className={input} />
        </Field>
        <Field label="Negative keywords" hint="Job titles containing any of these are skipped.">
          <textarea value={f.negative_keywords} onChange={set("negative_keywords")} rows={2} className={input} />
        </Field>
        <Field label="Excluded companies" hint="Never shown (e.g. tech giants).">
          <textarea value={f.excluded_companies} onChange={set("excluded_companies")} rows={2} className={input} />
        </Field>
      </div>
      <Button
        variant="primary"
        disabled={busy !== null}
        onClick={() =>
          run("save", async () => {
            await api("/api/settings", {
              method: "PUT",
              json: {
                full_name: f.full_name,
                email: f.email,
                phone: f.phone,
                linkedin_url: f.linkedin_url,
                target_roles: textToList(f.target_roles),
                negative_keywords: textToList(f.negative_keywords),
                excluded_companies: textToList(f.excluded_companies),
                years_experience: f.years_experience === "" ? null : Number(f.years_experience),
              },
            });
            onSaved();
            return "Saved. The next scan uses these filters.";
          })
        }
      >
        {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
      </Button>
      <Msg m={msg} />
    </Section>
  );
}

// ---------- 5. Job sources ----------
const TYPE_TONE: Record<string, "sky" | "violet" | "emerald" | "amber" | "slate" | "rose"> = {
  greenhouse: "emerald",
  lever: "violet",
  ashby: "sky",
  workable: "amber",
  comeet: "rose",
};

function SourcesSection() {
  const [sources, setSources] = useState<JobSource[] | null>(null);
  const [url, setUrl] = useState("");
  const [showHarvested, setShowHarvested] = useState(false);
  const [tests, setTests] = useState<Record<string, string>>({});
  const { busy, msg, run } = useAction();
  const load = useCallback(() => api<{ sources: JobSource[] }>("/api/sources").then((d) => setSources(d.sources)), []);
  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (src: JobSource) => {
    setSources((all) => all?.map((x) => (x.id === src.id ? { ...x, enabled: !x.enabled } : x)) ?? null);
    await api("/api/sources", { method: "PATCH", json: { id: src.id, enabled: !src.enabled, type: src.type, name: src.name } });
  };
  const test = async (src: JobSource) => {
    setTests((t) => ({ ...t, [src.id]: "testing…" }));
    try {
      const r = await api<{ total: number; matching: { title: string }[] }>("/api/sources/test", { method: "POST", json: { source: src } });
      setTests((t) => ({ ...t, [src.id]: `${r.total} jobs, ${r.matching.length} matching${r.matching[0] ? `: ${r.matching.slice(0, 2).map((m) => m.title).join(" · ")}` : ""}` }));
    } catch (e) {
      setTests((t) => ({ ...t, [src.id]: `❌ ${(e as Error).message}` }));
    }
  };

  const row = (src: JobSource) => (
    <li key={src.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <input type="checkbox" checked={src.enabled} onChange={() => toggle(src)} className="size-4 accent-sky-700" title={src.enabled ? "Enabled" : "Disabled"} />
      <span className={`font-medium ${src.enabled ? "text-slate-900" : "text-slate-400 line-through"}`}>{src.name || src.id}</span>
      <Badge tone={TYPE_TONE[src.type] ?? "slate"}>{src.type}</Badge>
      {src.url && (
        <a href={src.url} target="_blank" rel="noreferrer" className="max-w-[18rem] truncate text-xs text-sky-700 hover:underline">
          {src.url.replace(/^https?:\/\//, "")}
        </a>
      )}
      {tests[src.id] && <span className="text-xs text-slate-500">{tests[src.id]}</span>}
      <div className="ml-auto flex gap-1">
        {!["gmail", "pitango", "shushu"].includes(src.type) && (
          <Button variant="ghost" onClick={() => test(src)} title="Test Scrape">
            <FlaskConical className="size-4" />
          </Button>
        )}
        {src.kind === "custom" && (
          <Button
            variant="ghost"
            onClick={() =>
              run("delete", async () => {
                await api("/api/sources", { method: "DELETE", json: { id: src.id } });
                await load();
              })
            }
            title="Delete source"
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>
    </li>
  );

  const main = sources?.filter((x) => x.kind !== "harvested") ?? [];
  const harvested = sources?.filter((x) => x.kind === "harvested") ?? [];
  return (
    <Section id="settings-sources" title="Job Sources" subtitle={sources ? `${sources.filter((x) => x.enabled).length} of ${sources.length} enabled` : ""} defaultOpen={false}>
      <div className="flex gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste any careers or ATS board URL (Greenhouse, Lever, Comeet, Ashby, Workable, or a careers page)" className={input} />
        <Button
          variant="primary"
          disabled={busy !== null || !url.trim()}
          onClick={() =>
            run("add", async () => {
              const d = await api<{ source: JobSource }>("/api/sources", { method: "POST", json: { url } });
              setUrl("");
              await load();
              return `Added ${d.source.name} (${d.source.type}). Test Scrape to check it.`;
            })
          }
        >
          {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add Job Source ➕
        </Button>
      </div>
      <Msg m={msg} />
      {!sources ? (
        <Loader2 className="size-4 animate-spin text-slate-400" />
      ) : (
        <>
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">{main.map(row)}</ul>
          {harvested.length > 0 && (
            <div>
              <button onClick={() => setShowHarvested((v) => !v)} className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600">
                <ChevronDown className={`size-3.5 transition ${showHarvested ? "" : "-rotate-90"}`} /> Company ATS boards found automatically ({harvested.filter((x) => x.enabled).length}/{harvested.length} enabled)
              </button>
              {showHarvested && <ul className="mt-2 max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">{harvested.map(row)}</ul>}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

// ---------- 6. Email sync ----------
const ATS_SENDERS = ["comeet.co", "comeet.com", "greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "smartrecruiters.com", "hibob.com", "myworkday.com", "breezy.hr", "teamtailor.com"];
const SUBJECT_PHRASES = ["your application", "thank you for applying", "application received", "we received your application", "interview", "next steps", "your candidacy"];
const GMAIL_QUERY = `from:(${ATS_SENDERS.join(" OR ")}) OR subject:(${SUBJECT_PHRASES.map((p) => `"${p}"`).join(" OR ")})`;
const OUTLOOK_KEYWORDS = [...SUBJECT_PHRASES, ...ATS_SENDERS].join("; ");

function EmailSection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [provider, setProvider] = useState(s.email.provider);
  const [label, setLabel] = useState(s.email.label);
  const [labels, setLabels] = useState<string[]>([]);
  const [imap, setImap] = useState({ ...s.email.imap, password: "" });
  const [copied, setCopied] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(s.email.enabled);
  const { busy, msg, run } = useAction();
  const copy = (key: string, text: string) =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    });
  const save = () => api("/api/settings/email", { method: "PUT", json: { provider, label, imap: provider === "imap" ? imap : undefined } });
  return (
    <Section
      id="settings-email"
      title="Email Inbox Sync"
      subtitle={enabled ? `On · ${provider === "imap" ? "IMAP" : "Gmail (Google sign-in)"} · scans "${s.email.label}"` : "Off · Optional — ATS job boards work without email"}
      defaultOpen={false}
    >
      <label className="flex items-start gap-3 rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            const next = e.target.checked;
            setEnabled(next);
            run("toggle", async () => {
              await api("/api/settings/email", { method: "PUT", json: { enabled: next } });
              onSaved();
              return next ? "Email sync is on. Connect Gmail or IMAP below, then Test." : "Email sync is off. Scans skip job-alert emails and the Radar won't check replies.";
            });
          }}
          className="mt-0.5 size-4 accent-sky-700"
        />
        <span>
          <span className="font-medium text-slate-800">Enable email sync</span>
          <span className="block text-xs text-slate-500">
            Optional — ATS job boards work without email. When on, scans also read your job-alert emails (Gmail sign-in), and the Applied Radar picks up recruiter replies,
            interview invites and rejections.
          </span>
        </span>
      </label>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" checked={provider === "gmail_oauth"} onChange={() => setProvider("gmail_oauth")} className="accent-sky-700" /> Gmail (Google sign-in, same connection as job alerts)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={provider === "imap"} onChange={() => setProvider("imap")} className="accent-sky-700" /> IMAP (Gmail or Outlook app password)
        </label>
      </div>
      {provider === "imap" && (
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="IMAP host" hint="imap.gmail.com / outlook.office365.com">
            <input value={imap.host} onChange={(e) => setImap({ ...imap, host: e.target.value })} placeholder="imap.gmail.com" className={input} />
          </Field>
          <Field label="Port">
            <input value={imap.port} onChange={(e) => setImap({ ...imap, port: e.target.value })} placeholder="993" className={input} />
          </Field>
          <Field label="Email address">
            <input value={imap.address} onChange={(e) => setImap({ ...imap, address: e.target.value })} className={input} />
          </Field>
          <Field label="App password" hint={imap.hasPassword ? "Saved. Leave empty to keep it." : "Never your normal password: create an app password."}>
            <input value={imap.password} onChange={(e) => setImap({ ...imap, password: e.target.value })} type="password" autoComplete="off" className={input} />
          </Field>
        </div>
      )}
      <Field label="Label / folder to scan for application replies" hint='e.g. "INBOX" or a "Job Search" label your auto-label rule fills (see below).'>
        <div className="flex gap-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} list="email-labels" className={input} />
          <datalist id="email-labels">
            {labels.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <Button
            disabled={busy !== null}
            onClick={() =>
              run("labels", async () => {
                await save();
                const d = await api<{ labels: string[] }>("/api/settings/email?action=labels");
                setLabels(d.labels);
                return `Loaded ${d.labels.length} labels/folders: pick one from the field's suggestions.`;
              })
            }
          >
            {busy === "labels" ? <Loader2 className="size-4 animate-spin" /> : null} Load labels
          </Button>
        </div>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy !== null}
          onClick={() =>
            run("save", async () => {
              await save();
              onSaved();
              return "Saved.";
            })
          }
        >
          <Save className="size-4" /> Save
        </Button>
        <Button
          disabled={busy !== null}
          onClick={() =>
            run("test", async () => {
              await save();
              const d = await api<{ email: string; label: string; label_found: boolean; messages_in_label?: number }>("/api/settings/email");
              if (!d.label_found) throw new Error(`Connected as ${d.email}, but the label "${d.label}" doesn't exist.`);
              return `✅ Connected as ${d.email}. "${d.label}" has ${d.messages_in_label ?? "some"} messages.`;
            })
          }
        >
          {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />} Test Connection 📬
        </Button>
      </div>
      <Msg m={msg} />
      <details className="rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
        <summary className="cursor-pointer font-medium text-slate-700">Create Email Auto-Label Rule (optional)</summary>
        <div className="mt-2 space-y-3 text-slate-600">
          <p>
            Route application emails into one label (e.g. <b>Job Search</b>) automatically, then point the sync at that label. Gmail: Search options → paste the query → Create filter → Apply the
            label. Outlook: Rules → New rule → &quot;Subject or sender includes&quot; → the keywords → Move to folder.
          </p>
          <code className="block whitespace-pre-wrap break-all rounded bg-white p-2 text-xs ring-1 ring-slate-200">{GMAIL_QUERY}</code>
          <div className="flex gap-2">
            <Button onClick={() => copy("gmail", GMAIL_QUERY)}>
              <Copy className="size-4" /> {copied === "gmail" ? "Copied! ✓" : "Copy Gmail Filter Query"}
            </Button>
            <Button onClick={() => copy("outlook", OUTLOOK_KEYWORDS)}>
              <Copy className="size-4" /> {copied === "outlook" ? "Copied! ✓" : "Copy Outlook Rule Keywords"}
            </Button>
          </div>
        </div>
      </details>
    </Section>
  );
}

// ---------- 7. PDF & tailoring ----------
function PdfAndTailoringSection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [pdf, setPdf] = useState(s.config.pdf);
  const [t, setT] = useState({ ...s.config.tailoring, forbidden: s.config.tailoring.forbidden_strings.join("\n") });
  const { busy, msg, run } = useAction();
  const sizes = [8.5, 9, 9.5, 10];
  return (
    <Section id="settings-tailoring" title="PDF Layout, Tailoring Rules & Personal Voice" subtitle={`${pdf.font} ${pdf.font_size_pt}pt · ${pdf.word_min}-${pdf.word_max} words`} defaultOpen={false}>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="PDF font (ATS-safe)">
          <select value={pdf.font} onChange={(e) => setPdf({ ...pdf, font: e.target.value })} className={input}>
            {s.fonts.map((f) => (
              <option key={f} value={f}>
                {f === "Arial" ? "Arial / Helvetica Neue" : f}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Font size">
          <select value={pdf.font_size_pt} onChange={(e) => setPdf({ ...pdf, font_size_pt: Number(e.target.value) })} className={input}>
            {sizes.map((z) => (
              <option key={z} value={z}>
                {z}pt
              </option>
            ))}
          </select>
        </Field>
        <Field label="Words: min">
          <input type="number" value={pdf.word_min} onChange={(e) => setPdf({ ...pdf, word_min: Number(e.target.value) })} className={input} />
        </Field>
        <Field label="Words: max">
          <input type="number" value={pdf.word_max} onChange={(e) => setPdf({ ...pdf, word_max: Number(e.target.value) })} className={input} />
        </Field>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Core positioning pillars" hint="The generator ranks which 2-3 of these each job emphasizes.">
          <textarea value={t.pillars} onChange={(e) => setT({ ...t, pillars: e.target.value })} rows={5} className={input} />
        </Field>
        <Field label="Forbidden URLs / strings" hint="One per line. Stripped from every CV and letter (e.g. a portfolio domain).">
          <textarea value={t.forbidden} onChange={(e) => setT({ ...t, forbidden: e.target.value })} rows={5} className={`${input} font-mono text-xs`} />
        </Field>
      </div>
      <Field label="Custom CV instructions" hint="Extra rules for every tailored CV (they never override factual accuracy).">
        <textarea value={t.custom_instructions} onChange={(e) => setT({ ...t, custom_instructions: e.target.value })} rows={3} className={input} />
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Cover letter style examples" hint="Paste letters you wrote yourself. The AI matches the tone, never the content.">
          <textarea value={t.cover_letter_examples} onChange={(e) => setT({ ...t, cover_letter_examples: e.target.value })} rows={9} className={`${input} text-xs`} />
        </Field>
        <Field label="Personal outreach note style examples" hint="Short DMs / emails in your own voice.">
          <textarea value={t.outreach_examples} onChange={(e) => setT({ ...t, outreach_examples: e.target.value })} rows={9} className={`${input} text-xs`} />
        </Field>
      </div>
      <Button
        variant="primary"
        disabled={busy !== null}
        onClick={() =>
          run("save", async () => {
            await api("/api/settings", {
              method: "PUT",
              json: {
                pdf,
                tailoring: {
                  pillars: t.pillars,
                  forbidden_strings: t.forbidden.split("\n").map((x) => x.trim()).filter(Boolean),
                  custom_instructions: t.custom_instructions,
                  cover_letter_examples: t.cover_letter_examples,
                  outreach_examples: t.outreach_examples,
                },
              },
            });
            onSaved();
            return "Saved. style.css was updated; the next generated CV uses the new font and rules.";
          })
        }
      >
        {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
      </Button>
      <Msg m={msg} />
    </Section>
  );
}

// ---------- 8. Privacy & feedback ----------
function PrivacySection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [on, setOn] = useState(s.config.telemetry_enabled);
  const [repo, setRepo] = useState(s.config.feedback_repo_url);
  const { busy, msg, run } = useAction();
  return (
    <Section id="settings-privacy" title="Privacy & Feedback" defaultOpen={false}>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            run("save", async () => {
              await api("/api/settings", { method: "PUT", json: { telemetry_enabled: e.target.checked } });
              onSaved();
            });
          }}
          className="mt-0.5 size-4 accent-sky-700"
        />
        <span>
          <span className="font-medium text-slate-800">Share anonymous usage pulse (event counts only — zero personal data)</span>
          <span className="block text-xs text-slate-500">
            Sends only a random install ID, the event name (CV generated, application marked applied, Gmail synced, source added), the app version and OS. Never names, emails, CVs,
            company names or URLs. Nothing is sent unless a telemetry endpoint is configured.
          </span>
        </span>
      </label>
      <Field label="Feedback repository (GitHub)" hint="Where the Feedback / Suggest Idea 💬 link opens a new issue.">
        <div className="flex gap-2">
          <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="https://github.com/owner/repo" className={input} />
          <Button
            disabled={busy !== null}
            onClick={() =>
              run("repo", async () => {
                await api("/api/settings", { method: "PUT", json: { feedback_repo_url: repo } });
                onSaved();
                return "Saved.";
              })
            }
          >
            <Save className="size-4" /> Save
          </Button>
        </div>
      </Field>
      <Msg m={msg} />
    </Section>
  );
}
