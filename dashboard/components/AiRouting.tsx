"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, Loader2, Save, Sparkles, Trash2 } from "lucide-react";
import { COST_TAG, costTier } from "@/lib/aiKeys";
import {
  AUDIO_ENGINE_NAMES,
  LOCAL_WHISPER,
  OPENAI_TRANSCRIBE_MODEL,
  PROVIDER_NAMES,
  getRecommendedRouting,
  hasAudioProvider,
  type AudioEngine,
  type Connected,
  type ModelLists,
  type RouteProvider,
  type Routing,
} from "@/lib/aiRouting";

/**
 * Settings → AI Engine, top: which providers are connected, a vault to save keys for several providers side by side,
 * and "Route tasks separately" (cv_tailoring / audio_transcription / interview_analysis) with a cost-safe recommended mix.
 * Off = Single Model: the AI Engine form below runs everything (the original behavior).
 */
type RoutingState = {
  connected: Connected;
  masked: Partial<Record<RouteProvider, string>>;
  ollamaBaseUrl: string;
  enabled: boolean;
  explicit: boolean;
  saved: {
    cv_tailoring: { provider: string; model: string };
    interview_analysis: { provider: string; model: string } | null;
    audio_transcription: { engine: AudioEngine; model: string } | null;
  };
  effective: { analysis: { provider: string; label: string; model: string; mode: "auto" | "manual" } };
  audio: { route: AudioEngine; model: string; onePass: boolean };
};

const VAULT: { id: RouteProvider; label: string; placeholder: string; keyUrl: string }[] = [
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-…", keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", label: "OpenAI", placeholder: "sk-…", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", label: "Google Gemini", placeholder: "AIza…", keyUrl: "https://aistudio.google.com/apikey" },
  { id: "ollama", label: "Ollama (local)", placeholder: "http://localhost:11434/v1", keyUrl: "https://ollama.com" },
];

const input = "w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-sky-400 focus:bg-white";
const cacheKey = (p: string) => `cvstudio.models.${p}`;
const readCache = (p: string): string[] | null => {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(p)) ?? "null");
    return Array.isArray(c?.models) ? c.models : null;
  } catch {
    return null;
  }
};

async function fetchModels(provider: RouteProvider): Promise<string[] | null> {
  const res = await fetch("/api/settings/ai/models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider }) });
  const d = (await res.json().catch(() => ({}))) as { models?: string[] };
  if (!res.ok || !d.models?.length) return null;
  try {
    localStorage.setItem(cacheKey(provider), JSON.stringify({ models: d.models, at: Date.now() }));
  } catch {
    /* ignore */
  }
  return d.models;
}

const tagFor = (model: string, best: boolean) => [costTier(model) ? COST_TAG[costTier(model)!] : "", best ? "✨ Best for this task" : ""].filter(Boolean).join(" · ");

export function AiConnections({ fallbackModels, version, onChanged }: { fallbackModels: Partial<Record<RouteProvider, string[]>>; version: number; onChanged: () => void }) {
  const [st, setSt] = useState<RoutingState | null>(null);
  const [lists, setLists] = useState<ModelLists>({});
  const [keys, setKeys] = useState<Partial<Record<RouteProvider, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<{ cv: string; analysis: string; audio: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/ai/routing");
    const d = (await res.json().catch(() => null)) as (RoutingState & { ok: boolean }) | null;
    if (!d?.ok) return;
    setSt(d);
    setDraft({
      cv: `${d.saved.cv_tailoring.provider}|${d.saved.cv_tailoring.model}`,
      analysis: d.saved.interview_analysis
        ? `${d.saved.interview_analysis.provider}|${d.saved.interview_analysis.model}`
        : `${d.effective.analysis.mode === "manual" ? "manual" : d.effective.analysis.provider}|${d.effective.analysis.model}`,
      audio: d.saved.audio_transcription ? `${d.saved.audio_transcription.engine}|${d.saved.audio_transcription.model}` : `${d.audio.route}|${d.audio.route === "local" ? LOCAL_WHISPER : d.audio.model}`,
    });
  }, []);
  useEffect(() => {
    load();
  }, [load, version]);

  // Model lists for connected providers: cached list, else fetched once (free), else the built-in suggestions.
  useEffect(() => {
    if (!st) return;
    for (const p of ["anthropic", "openai", "gemini", "ollama"] as RouteProvider[]) {
      if (!st.connected[p]) continue;
      const cached = readCache(p);
      setLists((l) => ({ ...l, [p]: cached ?? l[p] ?? fallbackModels[p] ?? [] }));
      if (!cached) fetchModels(p).then((m) => m && setLists((l) => ({ ...l, [p]: m })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.connected.anthropic, st?.connected.openai, st?.connected.gemini, st?.connected.ollama]);

  const rec: Routing | null = useMemo(() => (st ? getRecommendedRouting(st.connected, lists) : null), [st, lists]);

  const run = async (id: string, fn: () => Promise<string | void>) => {
    setBusy(id);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error ?? `Request failed (${res.status}).`);
    return d;
  };

  if (!st || !draft || !rec) return null;
  const connectedCount = (["anthropic", "openai", "gemini", "ollama"] as RouteProvider[]).filter((p) => st.connected[p]).length;

  const saveKey = (p: RouteProvider) =>
    run(`key-${p}`, async () => {
      const d = await call("/api/settings/ai/keys", "PUT", { provider: p, key: keys[p] ?? "" });
      setKeys((k) => ({ ...k, [p]: "" }));
      await load();
      onChanged();
      const name = VAULT.find((v) => v.id === p)!.label;
      return d.autoEnabled ? `${name} saved. You now have more than one provider, so "Route tasks separately" is on: pick a model per task below, or Apply Recommended Mix.` : `${name} saved.`;
    });
  const removeKey = (p: RouteProvider) =>
    run(`del-${p}`, async () => {
      if (!confirm(`Remove the saved ${VAULT.find((v) => v.id === p)!.label} key from this computer?`)) return;
      await call(`/api/settings/ai/keys?provider=${p}`, "DELETE");
      await load();
      onChanged();
      return "Key removed.";
    });
  const toggle = (enabled: boolean) =>
    run("toggle", async () => {
      await call("/api/settings/ai/routing", "PUT", { enabled });
      await load();
      onChanged();
    });
  const applyMix = () =>
    setDraft({
      cv: `${rec.cv_tailoring.provider}|${rec.cv_tailoring.model}`,
      analysis: `${rec.interview_analysis.provider}|${rec.interview_analysis.model}`,
      audio: `${rec.audio_transcription.engine}|${rec.audio_transcription.model}`,
    });
  const saveRouting = () =>
    run("routing", async () => {
      const split = (v: string) => {
        const i = v.indexOf("|");
        return [v.slice(0, i), v.slice(i + 1)];
      };
      const [cvP, cvM] = split(draft.cv);
      const [anP, anM] = split(draft.analysis);
      const [auE, auM] = split(draft.audio);
      await call("/api/settings/ai/routing", "PUT", { enabled: true, cv: { provider: cvP, model: cvM }, analysis: { provider: anP, model: anM }, audio: { engine: auE, model: auM } });
      await load();
      onChanged();
      return "Task routing saved.";
    });

  /** Options for a text task: each connected provider's models (grouped), plus No-AI. */
  const textOptions = (task: "cv_tailoring" | "interview_analysis", current: string) => {
    const best = `${rec[task].provider}|${rec[task].model}`;
    const groups = (["anthropic", "openai", "gemini", "ollama"] as RouteProvider[])
      .filter((p) => st.connected[p])
      .map((p) => {
        const models = [...(lists[p] ?? [])];
        const [cp, cm] = [current.slice(0, current.indexOf("|")), current.slice(current.indexOf("|") + 1)];
        if (cp === p && cm && !models.includes(cm)) models.unshift(cm);
        return (
          <optgroup key={p} label={PROVIDER_NAMES[p]}>
            {models.map((m) => (
              <option key={m} value={`${p}|${m}`}>
                {m}
                {tagFor(m, `${p}|${m}` === best) ? `  ·  ${tagFor(m, `${p}|${m}` === best)}` : ""}
              </option>
            ))}
          </optgroup>
        );
      });
    const current0 = current.slice(0, current.indexOf("|"));
    const orphan = current0 && current0 !== "manual" && !st.connected[current0 as RouteProvider];
    return (
      <>
        {orphan && <option value={current}>{`${current.replace("|", " · ")} (not connected)`}</option>}
        {groups}
        <option value="manual|">{PROVIDER_NAMES.manual}{best === "manual|" ? "  ·  ✨ Best for this task" : ""}</option>
      </>
    );
  };
  const audioOptions = () => {
    const best = `${rec.audio_transcription.engine}|${rec.audio_transcription.model}`;
    const label = (engine: AudioEngine, model: string, text: string) => `${text}${`${engine}|${model}` === best ? "  ·  ✨ Best for this task" : ""}`;
    const flash = (lists.gemini ?? []).filter((m) => /flash/.test(m) && costTier(m) !== "premium");
    const current = draft.audio;
    return (
      <>
        {st.connected.gemini && (
          <optgroup label={AUDIO_ENGINE_NAMES.gemini}>
            {[...new Set([...(current.startsWith("gemini|") ? [current.slice(7)] : []), ...(flash.length ? flash : ["gemini-2.5-flash"])])].map((m) => (
              <option key={m} value={`gemini|${m}`}>
                {label("gemini", m, `Gemini Direct Audio · ${m}`)}
              </option>
            ))}
          </optgroup>
        )}
        {st.connected.openai && <option value={`openai|${OPENAI_TRANSCRIBE_MODEL}`}>{label("openai", OPENAI_TRANSCRIBE_MODEL, `OpenAI Transcribe · ${OPENAI_TRANSCRIBE_MODEL}`)}</option>}
        <option value={`local|${LOCAL_WHISPER}`}>{label("local", LOCAL_WHISPER, AUDIO_ENGINE_NAMES.local)}</option>
      </>
    );
  };

  const draftChanged = (() => {
    const s = st.saved;
    return (
      draft.cv !== `${s.cv_tailoring.provider}|${s.cv_tailoring.model}` ||
      !s.interview_analysis ||
      draft.analysis !== `${s.interview_analysis.provider}|${s.interview_analysis.model}` ||
      !s.audio_transcription ||
      draft.audio !== `${s.audio_transcription.engine}|${s.audio_transcription.model}`
    );
  })();

  const task = (title: string, sub: string, why: string, el: React.ReactNode, note?: React.ReactNode) => (
    <div className="grid gap-1.5 md:grid-cols-[13rem_1fr] md:items-start">
      <div>
        <p className="text-sm font-medium text-slate-800">{title}</p>
        <p className="text-xs text-slate-500">{sub}</p>
      </div>
      <div className="space-y-1">
        {el}
        <p className="flex items-start gap-1 text-xs text-slate-500">
          <Sparkles className="mt-0.5 size-3 shrink-0 text-indigo-500" /> {why}
        </p>
        {note}
      </div>
    </div>
  );

  return (
    <section id="ai-connections" className="scroll-mt-28 rounded-xl bg-white ring-1 ring-slate-200">
      <div className="border-b border-slate-100 px-4 py-3">
        <h3 className="font-semibold text-slate-900">Connected providers</h3>
        <div className="mt-2 flex flex-wrap gap-2" aria-label="Provider connection status">
          {VAULT.map((v) => (
            <span
              key={v.id}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
                st.connected[v.id] ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-slate-50 text-slate-500 ring-slate-200"
              }`}
            >
              {st.connected[v.id] ? <CheckCircle2 className="size-3.5" /> : <Circle className="size-3.5" />}
              {v.label}
              <span className="font-normal">{st.connected[v.id] ? (v.id === "ollama" ? "running" : "connected") : v.id === "ollama" ? "not running" : "no key"}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-4 p-4">
        <details className="rounded-lg ring-1 ring-slate-200" open={connectedCount === 0}>
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-800">API keys · save several providers side by side</summary>
          <div className="space-y-2 border-t border-slate-100 p-3">
            {VAULT.map((v) => (
              <div key={v.id} className="grid items-center gap-2 md:grid-cols-[9rem_1fr_auto]">
                <span className="text-sm text-slate-700">{v.label}</span>
                <input
                  aria-label={`${v.label} ${v.id === "ollama" ? "server URL" : "API key"}`}
                  type={v.id === "ollama" ? "text" : "password"}
                  autoComplete="off"
                  value={keys[v.id] ?? ""}
                  onChange={(e) => setKeys((k) => ({ ...k, [v.id]: e.target.value }))}
                  placeholder={v.id === "ollama" ? st.ollamaBaseUrl : st.masked[v.id] ? `Saved: ${st.masked[v.id]} (paste to replace)` : v.placeholder}
                  className={input}
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => saveKey(v.id)}
                    disabled={busy !== null || !(keys[v.id] ?? "").trim()}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {busy === `key-${v.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
                  </button>
                  {v.id !== "ollama" && st.masked[v.id] && (
                    <button type="button" onClick={() => removeKey(v.id)} disabled={busy !== null} aria-label={`Remove ${v.label} key`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600">
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            <p className="text-xs text-slate-500">Stored only in dashboard/.env.local on this computer (git-ignored). Saving a key here doesn&apos;t change which model is active.</p>
          </div>
        </details>

        <label className="flex items-start gap-3">
          <input type="checkbox" role="switch" checked={st.enabled} disabled={busy !== null} onChange={(e) => toggle(e.target.checked)} className="mt-1 size-4 accent-indigo-600" />
          <span>
            <span className="block text-sm font-medium text-slate-800">Route tasks separately</span>
            <span className="block text-xs text-slate-500">
              {st.enabled
                ? "Each task uses its own provider and model. Anything without a working key falls back to the AI Engine model below."
                : "Single Model: the AI Engine model below runs every task. Turns on automatically when you save a second provider key."}
            </span>
          </span>
        </label>

        {st.enabled && (
          <div className="space-y-4 rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200">
            {task(
              "CV tailoring",
              "CV, cover letter, outreach note, validation",
              rec.cv_tailoring.why,
              <select aria-label="CV tailoring model" value={draft.cv} onChange={(e) => setDraft({ ...draft, cv: e.target.value })} className={input}>
                {textOptions("cv_tailoring", draft.cv)}
              </select>,
            )}
            {task(
              "Audio transcription",
              "Interview recordings → transcript + speakers",
              rec.audio_transcription.why,
              <select aria-label="Audio transcription engine" value={draft.audio} onChange={(e) => setDraft({ ...draft, audio: e.target.value })} className={input}>
                {audioOptions()}
              </select>,
              !hasAudioProvider(st.connected) && (
                <p className="rounded-md bg-sky-50 px-2 py-1 text-xs text-sky-900 ring-1 ring-sky-200">
                  {st.connected.anthropic ? "Anthropic models can't process audio, so" : "Without a Gemini or OpenAI key,"} transcription runs locally in your browser for free. Connect a Gemini or OpenAI key for direct cloud
                  transcription (faster, with speaker separation).
                </p>
              ),
            )}
            {task(
              "Interview analysis",
              "Interview Prep + Post-Interview Review",
              rec.interview_analysis.why,
              <select aria-label="Interview analysis model" value={draft.analysis} onChange={(e) => setDraft({ ...draft, analysis: e.target.value })} className={input}>
                {textOptions("interview_analysis", draft.analysis)}
              </select>,
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={applyMix}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3 text-sm font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200 hover:bg-indigo-50"
              >
                <Sparkles className="size-4" /> Apply Recommended Mix
              </button>
              <button
                type="button"
                onClick={saveRouting}
                disabled={busy !== null || !draftChanged}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-700 px-3 text-sm font-semibold text-white shadow-sm hover:bg-sky-800 disabled:opacity-50"
              >
                {busy === "routing" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save routing
              </button>
              {draftChanged && <span className="text-xs text-amber-700">Unsaved changes</span>}
            </div>
          </div>
        )}
        {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-rose-600"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      </div>
    </section>
  );
}
