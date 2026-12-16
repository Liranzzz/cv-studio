"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { COST_TAG, costTier, recommendedModel } from "@/lib/aiKeys";

const CUSTOM = "__custom__";
const cacheKey = (provider: string) => `cvstudio.models.${provider}`;
type Cache = { models: string[]; at: number };

function readCache(provider: string): Cache | null {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(provider)) ?? "null") as Cache | null;
    return c && Array.isArray(c.models) ? c : null;
  } catch {
    return null;
  }
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/**
 * Model dropdown fed by the provider's live model list (POST /api/settings/ai/models), cached in localStorage per
 * provider. Fetches automatically when a key is pasted (or on first open with a saved key) and on "Refresh list".
 * After a fresh list, keeps the current model if listed, else picks the recommended one. "Custom model…" at the end
 * reveals a free-text Model ID.
 */
export function ModelPicker({
  provider,
  apiKey,
  hasSavedKey,
  baseURL,
  value,
  onChange,
  fallback,
  className,
  label = "Model",
}: {
  provider: string;
  apiKey: string;
  hasSavedKey: boolean;
  baseURL?: string;
  value: string;
  onChange: (m: string) => void;
  fallback: string[];
  className: string;
  label?: string;
}) {
  const [list, setList] = useState<Cache | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const seq = useRef(0);

  const models = list?.models.length ? list.models : fallback.filter(Boolean);
  const canFetch = provider === "ollama" || Boolean(apiKey.trim()) || hasSavedKey || (provider === "custom" && Boolean(baseURL));

  const refresh = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/ai/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, key: apiKey.trim() || undefined, baseURL: baseURL || undefined }),
      });
      const d = (await res.json().catch(() => ({}))) as { models?: string[]; error?: string };
      if (my !== seq.current) return; // a newer request (other provider / key) won
      if (!res.ok) throw new Error(d.error ?? `Couldn't load models (${res.status}).`);
      const fresh = { models: d.models ?? [], at: Date.now() };
      setList(fresh);
      try {
        localStorage.setItem(cacheKey(provider), JSON.stringify(fresh));
      } catch {
        /* storage full or blocked: the list still works for this session */
      }
      const cur = valueRef.current;
      const listed = fresh.models.includes(cur) || fresh.models.includes(`${cur}:latest`);
      if (fresh.models.length && !listed) {
        onChange(recommendedModel(provider, fresh.models));
        setCustom(false);
      }
    } catch (e) {
      if (my === seq.current) setError((e as Error).message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [provider, apiKey, baseURL, onChange]);

  // Provider switch: show the cached list instantly; fetch when there is none yet.
  useEffect(() => {
    const cached = readCache(provider);
    setList(cached);
    setError(null);
    setCustom(false);
    if (!cached && (provider === "ollama" || hasSavedKey)) refresh();
    // refresh is intentionally not a dependency: typing a key has its own (debounced) trigger below.
  }, [provider]);

  // A newly pasted key: fetch with it once typing pauses.
  useEffect(() => {
    if (apiKey.trim().length < 20) return;
    const t = setTimeout(refresh, 600);
    return () => clearTimeout(t);
  }, [apiKey]);

  // A saved value that isn't in the list (e.g. a model typed earlier) shows as custom.
  const inList = !value || models.includes(value) || models.includes(`${value}:latest`);
  const showCustom = custom || !inList;

  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <div className="flex gap-2">
        <select
          aria-label={label}
          value={showCustom ? CUSTOM : !value || models.includes(value) ? value : `${value}:latest`}
          onChange={(e) => {
            if (e.target.value === CUSTOM) {
              setCustom(true);
            } else {
              setCustom(false);
              onChange(e.target.value);
            }
          }}
          className={className}
        >
          {!value && !showCustom && <option value="">Pick a model</option>}
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
              {costTier(m) ? `  ·  ${COST_TAG[costTier(m)!]}` : ""}
            </option>
          ))}
          <option value={CUSTOM}>Custom model…</option>
        </select>
        <button
          type="button"
          onClick={refresh}
          disabled={loading || !canFetch}
          title={canFetch ? "Fetch the latest model list from the provider" : "Enter an API key first"}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Refresh list
        </button>
      </div>
      {showCustom && (
        <input aria-label="Custom model ID" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Model ID, e.g. gpt-5.1 or gemini-2.5-pro" className={className} autoFocus={custom} />
      )}
      <span className={`text-xs ${error ? "text-rose-600" : "text-slate-500"}`}>
        {error
          ? error
          : loading
            ? "Loading models from the provider…"
            : list && !list.models.length && provider === "ollama"
              ? "Ollama is running but has no models yet. Run `ollama pull llama3.2` in Terminal, then Refresh list."
              : list
              ? `${list.models.length} models from the provider · updated ${ago(list.at)}`
              : canFetch
                ? "Suggested models. Click Refresh list for the provider's full, current list."
                : "Paste an API key to load the provider's current models."}
      </span>
    </div>
  );
}
