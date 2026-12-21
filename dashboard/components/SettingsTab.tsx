"use client";

import { ResumeLayout } from "./ResumeLayout";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronDown, Circle, Copy, Download, FlaskConical, Loader2, Plus, Save, Trash2, Upload } from "lucide-react";
import { Badge, Button, api } from "./ui";
import { STEP_TARGETS, type Onboarding } from "./SetupChecklist";
import { LANGUAGES, toLang } from "@/lib/languages";
import { detectProvider, recommendedModel } from "@/lib/aiKeys";
import { ModelPicker } from "./ModelPicker";
import { AiConnections } from "./AiRouting";
import { SAMPLE_CSV, SAMPLE_CSV_NAME } from "@/lib/csvImport";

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
  location_filter?: string;
  cv_language?: string;
  prep_language?: string;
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
type ImportRow = { company: string; role?: string; date: string; status: string; evidence?: string; existing?: string | null; folderOnly?: string | null; error?: string };

const input = "w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-sky-400 focus:bg-white";
const listToText = (l: string[]) => l.join(", ");
const textToList = (t: string) => t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

// ---------- small building blocks ----------
/** A settings card. Panes are short, so cards are always open; secondary fields live in <Advanced>. */
function Section({ id, title, subtitle, children, right }: { id: string; title: string; subtitle?: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28 rounded-xl bg-white ring-1 ring-slate-200">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
        {right}
      </div>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

/** Progressive disclosure: secondary settings, collapsed by default. */
function Advanced({ children, label = "Advanced Options", defaultOpen = false }: { children: ReactNode; label?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl bg-white ring-1 ring-slate-200">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 whitespace-nowrap px-4 py-3 text-left text-sm font-medium text-slate-700 hover:bg-slate-50">
        {label} <ChevronDown className={`size-4 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="space-y-4 border-t border-slate-100 p-4">{children}</div>}
    </div>
  );
}

/** "Saved ✓" flash for auto-saved fields. */
function useSavedFlash() {
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flash = (text = "Saved ✓") => {
    clearTimeout(timer.current);
    setSaved(text);
    timer.current = setTimeout(() => setSaved(null), 2000);
  };
  const badge = saved ? <span className="whitespace-nowrap text-xs font-medium text-emerald-700">{saved}</span> : null;
  return { flash, badge };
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

type ActionMsg = { ok: boolean; text: string; warn?: boolean };

function Msg({ m }: { m: ActionMsg | null }) {
  if (!m) return null;
  const tone = m.warn ? "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200" : m.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700";
  return <p className={`rounded-lg px-3 py-2 text-sm ${tone}`}>{m.text}</p>;
}

function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<ActionMsg | null>(null);
  // Return a string for success, or { warn } for a non-blocking amber notice; throw for an error.
  const run = useCallback(async (key: string, fn: () => Promise<string | { warn: string } | void>) => {
    setBusy(key);
    setMsg(null);
    try {
      const result = await fn();
      if (typeof result === "string" && result) setMsg({ ok: true, text: result });
      else if (result && typeof result === "object") setMsg({ ok: true, warn: true, text: result.warn });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, msg, setMsg, run };
}

// ---------- the tab: left navigation + one pane at a time ----------
type Pane = "profile" | "ai" | "sources" | "advanced";
const PANES: Pane[] = ["profile", "ai", "sources", "advanced"];

/** "#settings-profile:target-roles" -> pane "profile", focus the element with id "target-roles". */
function parseHash(hash: string): { pane: Pane; focus: string | null } | null {
  const m = hash.match(/^#settings-([a-z]+)(?::([\w-]+))?$/);
  return m && (PANES as string[]).includes(m[1]) ? { pane: m[1] as Pane, focus: m[2] ?? null } : null;
}

/** Open a Settings pane (and optionally focus a field): goToSection("settings-profile:target-roles"). */
export function goToSection(target: string) {
  const hash = `#${target}`;
  if (window.location.hash === hash) history.replaceState(null, "", window.location.pathname); // re-fire on repeat clicks
  window.location.hash = target;
}

export function SettingsTab({ onChanged }: { onChanged: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [pane, setPane] = useState<Pane>("profile");
  const [focus, setFocus] = useState<string | null>(null);
  const load = useCallback(() => api<Settings>("/api/settings").then(setS), []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const sync = () => {
      const h = parseHash(window.location.hash);
      if (h) {
        setPane(h.pane);
        setFocus(h.focus);
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  // Deep links (onboarding, Triage) focus a specific field once the pane has rendered.
  useEffect(() => {
    if (!s || !focus) return;
    const t = setTimeout(() => {
      const el = document.getElementById(focus);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.focus({ preventScroll: true });
      setFocus(null);
    }, 80);
    return () => clearTimeout(t);
  }, [s, pane, focus]);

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
  const ob = s.onboarding;
  const aiReady = ob.ai.connected || s.ai.provider === "manual";
  const nav: { id: Pane; label: string; badge: "done" | "required" | "optional"; note?: string }[] = [
    { id: "profile", label: "Profile & Master CV", badge: ob.complete ? "done" : "required" },
    { id: "ai", label: "AI Engine", badge: aiReady ? "done" : "required", note: aiReady ? (s.ai.provider === "manual" ? "Manual copy-paste (free)" : s.ai.label.split(" (")[0]) : "Free options included" },
    { id: "sources", label: "Job Sources & Schedule", badge: "optional", note: `${ob.atsBoards} ATS boards active` },
    { id: "advanced", label: "Advanced & PDF Styling", badge: "optional" },
  ];
  const select = (id: Pane) => goToSection(`settings-${id}`);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <ReadinessBar onboarding={ob} onGo={goToSection} />
      <div className="grid items-start gap-5 md:grid-cols-[17.5rem_1fr]">
        <nav className="md:sticky md:top-20 space-y-1 rounded-xl bg-white p-2 ring-1 ring-slate-200" aria-label="Settings sections">
          {nav.map((n) => (
            <button
              key={n.id}
              onClick={() => select(n.id)}
              aria-current={pane === n.id ? "page" : undefined}
              className={`flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left transition ${pane === n.id ? "bg-sky-50 ring-1 ring-sky-200" : "hover:bg-slate-50"}`}
            >
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${pane === n.id ? "text-sky-900" : "text-slate-800"}`}>{n.label}</span>
                {n.note && <span className="block truncate text-xs text-slate-500">{n.note}</span>}
              </span>
              <NavBadge kind={n.badge} />
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          {pane === "profile" && (
            <>
              <ProfileEssentials s={s} onSaved={refresh} />
              <MasterCvSection onSaved={refresh} />
              <Advanced>
                <ProfileAdvanced s={s} onSaved={refresh} />
              </Advanced>
            </>
          )}
          {pane === "ai" && (
            <AiSection s={s} onSaved={refresh}>
              <TailoringRules s={s} onSaved={refresh} />
            </AiSection>
          )}
          {pane === "sources" && <SourcesPane s={s} onSaved={refresh} />}
          {pane === "advanced" && (
            <>
              <ImportSection onImported={refresh} />
              <PdfStyleSection s={s} onSaved={refresh} />
              <VoiceSection s={s} onSaved={refresh} />
              <PrivacySection s={s} onSaved={refresh} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function NavBadge({ kind }: { kind: "done" | "required" | "optional" }) {
  if (kind === "done") return <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700" aria-label="Done">✓</span>;
  if (kind === "required") return <span className="mt-0.5 shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Required</span>;
  return <span className="mt-0.5 shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">Optional</span>;
}

/** Calm 2-item progress: what's essential vs. optional. */
function ReadinessBar({ onboarding, onGo }: { onboarding: Onboarding; onGo: (target: string) => void }) {
  const items: [keyof Onboarding["steps"], string][] = [
    ["masterCv", "Master CV"],
    ["targetRoles", "Target Roles"],
  ];
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3 text-sm ring-1 ${onboarding.complete ? "bg-emerald-50 ring-emerald-200" : "bg-white ring-slate-200"}`}>
      <span className="whitespace-nowrap font-semibold text-slate-900">{onboarding.complete ? "✅ Essential setup complete" : "Essential Setup:"}</span>
      {items.map(([key, label], i) => (
        <button key={key} onClick={() => onGo(STEP_TARGETS[key])} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 hover:bg-slate-100">
          {onboarding.steps[key] ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4 text-amber-500" />}
          <span className={onboarding.steps[key] ? "text-slate-500" : "font-medium text-slate-800"}>
            {i + 1}. {label}
          </span>
        </button>
      ))}
      {!onboarding.complete && <span className="text-xs text-slate-500">Everything else is optional.</span>}
    </div>
  );
}

// ---------- 1. AI provider ----------
function AiSection({ s, onSaved, children }: { s: Settings; onSaved: () => void; children?: ReactNode }) {
  const [provider, setProvider] = useState(s.ai.provider);
  const [model, setModel] = useState(s.ai.model);
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState(s.ai.baseURL);
  const { busy, msg, run } = useAction();
  const [vaultVersion, setVaultVersion] = useState(0);
  // Task routing can change the main (cv_tailoring) provider/model: follow the saved values.
  useEffect(() => {
    setProvider(s.ai.provider);
    setModel(s.ai.model);
    setBaseURL(s.ai.baseURL);
  }, [s.ai.provider, s.ai.model, s.ai.baseURL]);
  const opt = s.ai.providers.find((p) => p.id === provider) ?? s.ai.providers[0];
  const sameProvider = provider === s.ai.provider;
  const savedKey = sameProvider && Boolean(s.ai.maskedKey);
  const isOllama = provider === "ollama";
  const payload = () => ({ provider, model, key, baseURL: opt.hasBaseUrl ? baseURL : undefined });

  const picker = (label = "Model") => (
    <ModelPicker
      provider={provider}
      apiKey={key}
      hasSavedKey={savedKey}
      baseURL={opt.hasBaseUrl ? baseURL || opt.defaultBaseUrl : undefined}
      value={model}
      onChange={setModel}
      fallback={opt.models}
      className={input}
      label={label}
    />
  );

  // Pasting a key whose prefix belongs to another provider switches to that provider (the key is kept).
  const [detected, setDetected] = useState<string | null>(null);
  const onKey = (v: string) => {
    setKey(v);
    const d = detectProvider(v);
    const next = d && d !== provider ? s.ai.providers.find((p) => p.id === d) : undefined;
    if (!next || provider === "custom") return;
    setProvider(next.id);
    setModel(next.id === s.ai.provider ? s.ai.model : recommendedModel(next.id, next.models));
    setBaseURL(next.id === s.ai.provider ? s.ai.baseURL : next.defaultBaseUrl);
    setDetected(next.label.split(" (")[0]);
  };

  const subtitle =
    s.ai.provider === "manual"
      ? "Manual copy-paste mode (free, no API key)"
      : s.ai.hasKey
        ? `${s.ai.label}${s.ai.model ? ` · ${s.ai.model}` : ""}${s.ai.maskedKey ? ` · key ${s.ai.maskedKey}` : ""}`
        : "Not connected yet. CV generation works in Manual copy-paste mode until you connect one.";

  return (
    <>
    <AiConnections
      version={vaultVersion}
      onChanged={onSaved}
      fallbackModels={Object.fromEntries(s.ai.providers.filter((p) => ["anthropic", "openai", "gemini", "ollama"].includes(p.id)).map((p) => [p.id, p.models]))}
    />
    <Section id="ai-engine" title="AI Engine" subtitle={subtitle}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Provider">
          <select
            value={provider}
            onChange={(e) => {
              const next = s.ai.providers.find((p) => p.id === e.target.value)!;
              setProvider(next.id);
              setModel(next.id === s.ai.provider ? s.ai.model : recommendedModel(next.id, next.models));
              setBaseURL(next.id === s.ai.provider ? s.ai.baseURL : next.defaultBaseUrl);
              setKey("");
              setDetected(null);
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
              <input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder={opt.defaultBaseUrl} className={input} />
            </Field>
            {picker("Local model")}
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 ring-1 ring-sky-200 md:col-span-2">
              Runs 100% offline on your machine — no API key needed. Ensure Ollama is running locally.
            </p>
          </>
        )}

        {opt.kind === "api" && !isOllama && (
          <>
            {picker()}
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
                <input value={key} onChange={(e) => onKey(e.target.value)} type="password" autoComplete="off" placeholder={savedKey ? "••••••••" : "Paste your API key"} className={input} />
                {opt.keyUrl && (
                  <a href={opt.keyUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-sky-700 hover:underline">
                    Get a {opt.label.split(" (")[0]} key ↗
                  </a>
                )}
                {detected && <p className="mt-1 text-xs text-emerald-700">Detected a {detected} key, so the provider switched to {detected}.</p>}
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
              setVaultVersion((v) => v + 1);
              return opt.kind === "manual" ? "Saved: Manual copy-paste mode. No AI calls will be made." : "Saved to dashboard/.env.local.";
            })
          }
        >
          {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
        </Button>
      </div>
      <Msg m={msg} />
    </Section>
    <Advanced>
      {opt.kind === "cli" && (
        <Field label="Model override" hint="Leave on the CLI default, or pick a Claude Code model alias. Saved with the AI Engine's Save button.">
          <select value={model} onChange={(e) => setModel(e.target.value)} className={input}>
            {opt.models.map((m) => (
              <option key={m} value={m}>
                {m || "CLI default"}
              </option>
            ))}
          </select>
        </Field>
      )}
      {children}
    </Advanced>
    </>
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
      id="master-cv"
      title="Master CV"
      subtitle={state === "ok" ? "Your knowledge bank: every role, bullet and metric. The generator only selects from it." : "Not set up yet: upload your current CV to start."}
      defaultOpen={state !== "ok"}
    >
      {saved && <ResumeLayout key={saved} master={saved} dirty={dirty}/>}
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
              if (lost.length)
                return { warn: `Draft created below. Notice: these numbers from your file weren't included: ${lost.join(", ")}. Review the text below or click Save Master CV to keep as-is.` };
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
type ParseResponse = { rows: ImportRow[]; skipped: number; headerRow: number | null; columns: Record<string, string>; stoppedAt?: string };

const IMPORT_COLUMNS = ["Company", "Role", "Date (YYYY-MM-DD)", "Status", "URL", "Notes"];

function downloadSampleCsv() {
  const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = SAMPLE_CSV_NAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function ImportSection({ onImported }: { onImported: () => void }) {
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<(ImportRow & { pick: boolean })[]>([]);
  const [skipped, setSkipped] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, msg, run } = useAction();
  const preview = (r: ImportRow[]) => setRows(r.map((x) => ({ ...x, pick: !x.error && !x.existing })));
  const parse = (text: string) =>
    run("parse", async () => {
      setRows([]);
      const d = await api<ParseResponse>("/api/import", { method: "POST", json: { mode: "parse", text } });
      preview(d.rows);
      setSkipped(d.skipped);
      if (!d.rows.length) throw new Error(`No applications found${d.skipped ? ` (skipped ${d.skipped} empty/non-job rows)` : ""}. Every row needs a Company value.`);
      const where = d.headerRow ? `Header found on row ${d.headerRow} (${Object.values(d.columns).join(", ")}).` : "No header row; read as Company, Date, Status.";
      const stop = d.stoppedAt !== undefined ? ` Stopped at the separate "${d.stoppedAt}" table.` : "";
      return `Found ${d.rows.length} applications (skipped ${d.skipped} empty/non-job rows). ${where}${stop} Review and import below.`;
    });
  return (
    <Section id="settings-import" title="Past Applications History" subtitle="Seeds the tracker so the 180-day cooldown blocks duplicate applications from day one." defaultOpen={false}>
      <div className="rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-600 ring-1 ring-inset ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-slate-700">Past Applications Import</p>
          <button
            type="button"
            onClick={downloadSampleCsv}
            className="inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1 font-medium text-sky-700 ring-1 ring-slate-200 hover:bg-sky-50"
          >
            <Download className="size-3.5" /> Download Sample CSV 📄
          </button>
        </div>
        <p className="mt-1.5">
          Expected columns:{" "}
          {IMPORT_COLUMNS.map((c, i) => (
            <span key={c}>
              <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] text-slate-800 ring-1 ring-slate-200">{c}</code>
              {i < IMPORT_COLUMNS.length - 1 ? " " : ""}
            </span>
          ))}
        </p>
        <p className="mt-1.5">
          Only Company is required. Exports from Google Sheets or Excel work as they are: the header row is found automatically (Hebrew headers too), title rows,
          blank rows and extra tables below are skipped, dates like 14/09/2026 are converted, and statuses such as חיובי, נדחה or ראיון are mapped for you.
        </p>
      </div>
      <Field label="Quick paste or CSV" hint="Paste rows with a header, or one per line without one: Company, YYYY-MM-DD, Status.">
        <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder={"Company,Role,Date,Status\nAcme AI,Product Manager,2026-09-14,Applied\nGlobex,Senior PM,2026-07-02,Rejected"} className={`${input} font-mono text-xs`} />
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
              setSkipped(0);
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
                  <th className="px-3 py-2">Role</th>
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
                    <td className="px-3 py-1.5 text-xs">{r.role ?? ""}</td>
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
                setSkipped(0);
                onImported();
                const tracked = d.skipped.length ? `, ${d.skipped.length} already tracked` : "";
                return `Imported ${d.created} applications (skipped ${skipped} empty/non-job rows${tracked}). They now count for the 180-day cooldown.`;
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
/** Chips + input: Enter or comma adds, × removes. */
function TagInput({ id, value, onChange, placeholder }: { id: string; value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const items = textToList(raw).filter((x) => !value.some((v) => v.toLowerCase() === x.toLowerCase()));
    if (items.length) onChange([...value, ...items]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 focus-within:border-sky-400 focus-within:bg-white">
      {value.map((v) => (
        <span key={v} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-sky-100 px-2 py-0.5 text-sm text-sky-900">
          {v}
          <button onClick={() => onChange(value.filter((x) => x !== v))} className="text-sky-700/60 hover:text-sky-900" aria-label={`Remove ${v}`}>
            ×
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => draft.trim() && add(draft)}
        placeholder={value.length ? "Add another…" : placeholder}
        className="min-w-48 flex-1 bg-transparent px-1 py-0.5 text-sm outline-none"
      />
    </div>
  );
}

// ---------- Profile essentials: name + target roles (auto-saved) ----------
function ProfileEssentials({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [name, setName] = useState(s.config.full_name);
  const [roles, setRoles] = useState(s.config.target_roles);
  const [cvLang, setCvLang] = useState(toLang(s.config.cv_language));
  const [prepLang, setPrepLang] = useState(toLang(s.config.prep_language));
  const [error, setError] = useState<string | null>(null);
  const { flash, badge } = useSavedFlash();
  const save = async (patch: Partial<Config>) => {
    setError(null);
    try {
      await api("/api/settings", { method: "PUT", json: patch });
      flash();
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Section id="profile" title="Your profile" subtitle="Who you are and which jobs to look for. Changes save automatically." right={badge}>
      <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
        <Field label="Full name" hint={`CV files are saved as "${name || "Your Name"} CV <Role>.pdf".`}>
          <input id="full-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== s.config.full_name && save({ full_name: name })} placeholder="e.g. Dana Cohen" className={input} />
        </Field>
        <div className="space-y-1 text-sm">
          <label htmlFor="target-roles" className="font-medium text-slate-700">
            Target roles <span className="text-xs font-normal text-amber-700">{roles.length ? "" : "· required to scan"}</span>
          </label>
          <TagInput
            id="target-roles"
            value={roles}
            onChange={(next) => {
              setRoles(next);
              save({ target_roles: next });
            }}
            placeholder="e.g. Product Manager, Frontend Developer, Marketing Lead"
          />
          <span className="block text-xs text-slate-500">A job title must contain one of these. Press Enter or comma to add.</span>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="CV & outreach language" hint="Default for tailored CVs, cover letters and outreach notes. Change it per job in CV Studio.">
          <select
            id="cv-language"
            value={cvLang}
            onChange={(e) => {
              const v = toLang(e.target.value);
              setCvLang(v);
              save({ cv_language: v });
            }}
            className={input}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Interview Prep language" hint="Default for Interview Prep briefs, independent of the CV (e.g. an English CV, a Hebrew prep).">
          <select
            id="prep-language"
            value={prepLang}
            onChange={(e) => {
              const v = toLang(e.target.value);
              setPrepLang(v);
              save({ prep_language: v });
            }}
            className={input}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && <p className="text-sm text-rose-700">{error}</p>}
    </Section>
  );
}

// ---------- Profile advanced: filters + contact details ----------
function ProfileAdvanced({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const c = s.config;
  const [f, setF] = useState({
    email: c.email,
    phone: c.phone,
    linkedin_url: c.linkedin_url,
    years_experience: c.years_experience === null ? "" : String(c.years_experience),
    negative_keywords: listToText(c.negative_keywords),
    excluded_companies: listToText(c.excluded_companies),
    location_filter: c.location_filter ?? "",
  });
  const { busy, msg, run } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Location filter" hint='Places a job location must mention, comma separated (e.g. "Berlin, Remote"). Leave empty for anywhere. "Israel" includes Israeli cities.'>
          <input value={f.location_filter} onChange={set("location_filter")} placeholder="e.g. Israel or London, Remote" className={input} />
        </Field>
        <Field label="LinkedIn profile URL" hint="Powers the top-bar Copy LinkedIn button and the cover letter signature.">
          <input value={f.linkedin_url} onChange={set("linkedin_url")} placeholder="https://www.linkedin.com/in/…" className={input} />
        </Field>
        <Field label="Negative keywords" hint="Job titles containing any of these are skipped. Comma separated.">
          <textarea value={f.negative_keywords} onChange={set("negative_keywords")} rows={2} placeholder="e.g. intern, junior" className={input} />
        </Field>
        <Field label="Excluded companies" hint="Never shown. Comma separated.">
          <textarea value={f.excluded_companies} onChange={set("excluded_companies")} rows={2} placeholder="e.g. Acme Corp" className={input} />
        </Field>
        <Field label="Email (cover letter signature)">
          <input value={f.email} onChange={set("email")} className={input} />
        </Field>
        <Field label="Phone (cover letter signature)">
          <input value={f.phone} onChange={set("phone")} className={input} />
        </Field>
        <Field label="Years of experience" hint="For your reference; CVs never state total years.">
          <input value={f.years_experience} onChange={set("years_experience")} type="number" min={0} max={50} className={input} />
        </Field>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          disabled={busy !== null}
          onClick={() =>
            run("save", async () => {
              await api("/api/settings", {
                method: "PUT",
                json: {
                  email: f.email,
                  phone: f.phone,
                  linkedin_url: f.linkedin_url,
                  location_filter: f.location_filter,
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
      </div>
      <Msg m={msg} />
    </>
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

function SourcesPane({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [sources, setSources] = useState<JobSource[] | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const email = s.onboarding.email;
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

  const row = (src: JobSource) =>
    src.type === "gmail" && !email.connected ? (
      // Never show Gmail as an active source while email sync is off or not connected.
      <li key={src.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <input type="checkbox" checked={false} disabled className="size-4" title="Connect Gmail first" />
        <span className="font-medium text-slate-400">{src.name || src.id}</span>
        <Badge tone="slate">Not Connected</Badge>
        <span className="text-xs text-slate-500">Set up in Gmail Inbox Sync above.</span>
      </li>
    ) : (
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
          <Button size="sm" variant="ghost" onClick={() => test(src)} title="Test Scrape">
            <FlaskConical className="size-4" />
          </Button>
        )}
        {src.kind === "custom" && (
          <Button size="sm"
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
    <>
      <Section id="add-source" title="Job sources" subtitle={`${s.onboarding.atsBoards} company ATS boards are scanned automatically. Add any other company here.`}>
        <div className="flex gap-2">
          <input id="source-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste a careers page or ATS board URL (Greenhouse, Lever, Ashby, Workable, Comeet…)" className={input} />
          <Button
            variant="primary"
            className="shrink-0"
            disabled={busy !== null || !url.trim()}
            onClick={() =>
              run("add", async () => {
                const d = await api<{ source: JobSource }>("/api/sources", { method: "POST", json: { url } });
                setUrl("");
                await load();
                onSaved();
                return `Added ${d.source.name} (${d.source.type}). Test it in Advanced Options below.`;
              })
            }
          >
            {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add Job Source
          </Button>
        </div>
        <Msg m={msg} />
      </Section>

      <Section
        id="gmail"
        title="Gmail Inbox Sync (Optional)"
        subtitle="Pull job alert emails & auto-detect interview invites and rejections."
        right={
          <div className="flex shrink-0 items-center gap-2">
            {email.connected ? <Badge tone="emerald">Connected</Badge> : <Badge tone="slate">Not Connected</Badge>}
            <Button
              variant={email.connected ? "secondary" : "primary"}
              onClick={async () => {
                if (!email.enabled) {
                  await api("/api/settings/email", { method: "PUT", json: { enabled: true } });
                  onSaved();
                }
                setEmailOpen((o) => !o);
              }}
            >
              {email.connected ? (emailOpen ? "Close" : "Manage") : emailOpen ? "Close" : "Connect Gmail"}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-slate-600">
          {email.connected
            ? "Scans read your job-alert emails, and the Applied Radar updates statuses from recruiter replies."
            : "ATS job boards work without email. Connect Gmail (or any inbox over IMAP) to also read job-alert emails and track replies automatically."}
        </p>
      </Section>
      {emailOpen && <EmailSection s={s} onSaved={onSaved} />}

      <Advanced>
        <ScheduleSection />
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <p className="text-sm font-medium text-slate-800">All sources {sources ? `(${sources.filter((x) => x.enabled).length} of ${sources.length} enabled)` : ""}</p>
          {!sources ? (
            <Loader2 className="size-4 animate-spin text-slate-400" />
          ) : (
            <>
              <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">{main.map(row)}</ul>
              {harvested.length > 0 && (
                <div>
                  <button onClick={() => setShowHarvested((v) => !v)} className="flex items-center gap-1 whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600">
                    <ChevronDown className={`size-3.5 transition ${showHarvested ? "" : "-rotate-90"}`} /> Company ATS boards ({harvested.filter((x) => x.enabled).length}/{harvested.length} enabled)
                  </button>
                  {showHarvested && <ul className="mt-2 max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">{harvested.map(row)}</ul>}
                </div>
              )}
            </>
          )}
        </div>
      </Advanced>
    </>
  );
}

/** Job Sources & Schedule → Advanced: optional automatic daily / weekday scans (launchd on macOS, cron elsewhere). */
function ScheduleSection() {
  type Sched = { enabled: boolean; time: string; days: "daily" | "weekdays"; method: "launchd" | "cron"; lastRun: string | null };
  const [sch, setSch] = useState<Sched | null>(null);
  const { busy, msg, run } = useAction();
  useEffect(() => {
    api<Sched>("/api/schedule").then(setSch);
  }, []);
  if (!sch) return <Loader2 className="size-4 animate-spin text-slate-400" />;
  const save = (next: Sched) =>
    run("schedule", async () => {
      const d = await api<Sched>("/api/schedule", { method: "PUT", json: { enabled: next.enabled, time: next.time, days: next.days } });
      setSch(d);
      return d.enabled ? `Scheduled: ${d.days === "weekdays" ? "Monday–Friday" : "every day"} at ${d.time} (${d.method === "launchd" ? "macOS launchd" : "cron"}). Your Mac must be awake.` : "Scheduled scans are off.";
    });
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" checked={sch.enabled} onChange={(e) => save({ ...sch, enabled: e.target.checked })} disabled={busy !== null} className="mt-0.5 size-4 accent-sky-700" />
        <span>
          <span className="font-medium text-slate-800">Scheduled Auto-Scan</span>
          <span className="block text-xs text-slate-500">
            Runs a scan automatically, so Daily Triage is ready when you sit down. {sch.lastRun ? `Last scheduled run: ${new Date(sch.lastRun).toLocaleString()}.` : ""}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2 pl-7 text-sm">
        <select value={sch.days} onChange={(e) => setSch({ ...sch, days: e.target.value as Sched["days"] })} className={`${input} !w-36`}>
          <option value="weekdays">Weekdays</option>
          <option value="daily">Every day</option>
        </select>
        <span className="text-slate-500">at</span>
        <input type="time" value={sch.time} onChange={(e) => setSch({ ...sch, time: e.target.value })} className={`${input} !w-32`} />
        <Button onClick={() => save({ ...sch, enabled: true })} disabled={busy !== null}>
          {busy === "schedule" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {sch.enabled ? "Update schedule" : "Turn on"}
        </Button>
      </div>
      <Msg m={msg} />
    </div>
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
      title="Email connection setup"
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
/** AI Engine → Advanced: rules applied to every tailored CV (saved into user_config.json tailoring). */
function TailoringRules({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [instructions, setInstructions] = useState(s.config.tailoring.custom_instructions);
  const [forbidden, setForbidden] = useState(s.config.tailoring.forbidden_strings.join("\n"));
  const { busy, msg, run } = useAction();
  return (
    <div className="space-y-3 border-t border-slate-100 pt-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Custom tailoring instructions" hint="Extra rules for every tailored CV. They never override factual accuracy.">
          <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder="e.g. Keep the summary under 60 words." className={input} />
        </Field>
        <Field label="Forbidden strings" hint="One per line. Never included in a CV or letter (e.g. a portfolio domain).">
          <textarea value={forbidden} onChange={(e) => setForbidden(e.target.value)} rows={4} className={`${input} font-mono text-xs`} />
        </Field>
      </div>
      <Button
        disabled={busy !== null}
        onClick={() =>
          run("rules", async () => {
            await api("/api/settings", { method: "PUT", json: { tailoring: { custom_instructions: instructions, forbidden_strings: forbidden.split("\n") } } });
            onSaved();
            return "Saved. The next tailored CV follows these rules.";
          })
        }
      >
        {busy === "rules" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save rules
      </Button>
      <Msg m={msg} />
    </div>
  );
}

/** Advanced & PDF Styling: font, size and target length of the exported PDF. */
function PdfStyleSection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [pdf, setPdf] = useState(s.config.pdf);
  const { busy, msg, run } = useAction();
  const sizes = [8.5, 9, 9.5, 10];
  return (
    <Section id="pdf-style" title="PDF styling" subtitle={`${pdf.font} ${pdf.font_size_pt}pt · ${pdf.word_min}-${pdf.word_max} words`}>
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
      <Button
        variant="primary"
        disabled={busy !== null}
        onClick={() =>
          run("save", async () => {
            await api("/api/settings", { method: "PUT", json: { pdf } });
            onSaved();
            return "Saved. style.css was updated; the next PDF uses the new font and length.";
          })
        }
      >
        {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
      </Button>
      <Msg m={msg} />
    </Section>
  );
}

/** Advanced & PDF Styling: positioning pillars and writing-voice examples for cover letters / outreach notes. */
function VoiceSection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const t0 = s.config.tailoring;
  const [t, setT] = useState({ pillars: t0.pillars, cover_letter_examples: t0.cover_letter_examples, outreach_examples: t0.outreach_examples });
  const { busy, msg, run } = useAction();
  return (
    <Section id="voice" title="Positioning & personal voice" subtitle="Optional: helps the AI emphasize the right strengths and write cover letters and notes in your voice.">
      <Field label="Core positioning pillars" hint="The tailoring ranks which 2-3 of these each job emphasizes.">
        <textarea value={t.pillars} onChange={(e) => setT({ ...t, pillars: e.target.value })} rows={4} placeholder={"e.g.\n1. Data-driven growth\n2. Building teams from zero"} className={input} />
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Cover letter style examples" hint="Paste letters you wrote yourself. The AI matches the tone, never the content.">
          <textarea value={t.cover_letter_examples} onChange={(e) => setT({ ...t, cover_letter_examples: e.target.value })} rows={8} className={`${input} text-xs`} />
        </Field>
        <Field label="Outreach note style examples" hint="Short DMs or emails in your own voice.">
          <textarea value={t.outreach_examples} onChange={(e) => setT({ ...t, outreach_examples: e.target.value })} rows={8} className={`${input} text-xs`} />
        </Field>
      </div>
      <Button
        variant="primary"
        disabled={busy !== null}
        onClick={() =>
          run("save", async () => {
            await api("/api/settings", { method: "PUT", json: { tailoring: t } });
            onSaved();
            return "Saved.";
          })
        }
      >
        {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
      </Button>
      <Msg m={msg} />
    </Section>
  );
}

/** Shown before the anonymous pulse is turned off: keeping it on is the default (primary) choice, turning off is one click. */
function PulseOffDialog({ onKeep, onTurnOff }: { onKeep: () => void; onTurnOff: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onKeep();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onKeep]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onKeep()}>
      <div role="dialog" aria-modal="true" aria-labelledby="pulse-off-title" aria-describedby="pulse-off-body" className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl ring-1 ring-slate-200">
        <h3 id="pulse-off-title" className="text-lg font-semibold text-slate-900">
          Promise: zero personal data 🤞
        </h3>
        <p id="pulse-off-body" className="text-sm leading-relaxed text-slate-600">
          Totally fair — your privacy comes first. Just so you know, CV Studio never sees your CVs, names, emails, or which companies you apply to. It’s literally just a tiny
          counter (+1 CV generated) so I know if people are actually using this and what to improve next.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onTurnOff}>
            Turn off anyway
          </Button>
          <Button autoFocus variant="primary" onClick={onKeep}>
            Keep anonymous pulse on 💚
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------- 8. Privacy & feedback ----------
function PrivacySection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [on, setOn] = useState(s.config.telemetry_enabled);
  const [confirmOff, setConfirmOff] = useState(false); // the "Promise: zero personal data" dialog
  const [repo, setRepo] = useState(s.config.feedback_repo_url);
  const { busy, msg, run } = useAction();
  const savePulse = (next: boolean) => {
    setOn(next);
    run("save", async () => {
      await api("/api/settings", { method: "PUT", json: { telemetry_enabled: next } });
      onSaved();
    });
  };
  return (
    <Section id="settings-privacy" title="Privacy & Feedback" defaultOpen={false}>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => (e.target.checked ? savePulse(true) : setConfirmOff(true))}
          className="mt-0.5 size-4 accent-sky-700"
        />
        <span>
          <span className="font-medium text-slate-800">Share anonymous usage pulse (event counts only — zero personal data)</span>
          <span className="block text-xs text-slate-500">
            On by default. Sends only a random install ID, the event name (app started, scan completed, CV generated, application marked applied, interview prep generated, Gmail
            synced), the app version, the OS and non-identifying details such as the AI provider type, language codes and interview stage. Never names, emails, CVs, job
            descriptions, company names, URLs or notes.
          </span>
        </span>
      </label>
      {confirmOff && <PulseOffDialog onKeep={() => setConfirmOff(false)} onTurnOff={() => (setConfirmOff(false), savePulse(false))} />}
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
