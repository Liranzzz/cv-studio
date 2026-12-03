"use client";

import { ArrowRight, CheckCircle2, Circle, X } from "lucide-react";

export type Onboarding = {
  steps: { aiKey: boolean; masterCv: boolean; searchProfile: boolean; firstSource: boolean };
  complete: boolean;
  masterCv: "missing" | "template" | "ok";
  hasTracker: boolean;
};

/** Settings section each step opens. */
export const STEP_TARGETS: Record<keyof Onboarding["steps"], string> = {
  aiKey: "settings-ai",
  masterCv: "settings-master-cv",
  searchProfile: "settings-identity",
  firstSource: "settings-sources",
};

const STEPS: { key: keyof Onboarding["steps"]; title: string; hint: string; action: string }[] = [
  { key: "aiKey", title: "Choose how AI runs", hint: "Free: Manual copy-paste (no key), local Ollama, a free Gemini or Groq key, or your Claude Pro plan via the Claude Code CLI. Or any paid API key.", action: "Choose" },
  { key: "masterCv", title: "Master CV ready", hint: "Import a PDF / DOCX or paste your CV; it becomes Master_CV.md, the only source of facts.", action: "Import CV" },
  { key: "searchProfile", title: "Search profile", hint: "Your name and the roles you're looking for.", action: "Set roles" },
  { key: "firstSource", title: "First job source", hint: "Add a company board or careers page. Email sync is optional — ATS job boards work without email.", action: "Add source" },
];

/** First-run checklist: 4 steps, each linking to the Settings section that completes it. */
export function SetupChecklist({ onboarding, onGo, onDismiss, children }: { onboarding: Onboarding; onGo: (sectionId: string) => void; onDismiss?: () => void; children?: React.ReactNode }) {
  const done = STEPS.filter((s) => onboarding.steps[s.key]).length;
  return (
    <div className={`rounded-xl p-4 ring-1 ${onboarding.complete ? "bg-white ring-slate-200" : "bg-sky-50 ring-sky-200"}`}>
      <div className="mb-3 flex items-center gap-3">
        <p className="flex-1 text-sm font-semibold text-slate-900">
          {onboarding.complete ? "✅ Setup complete" : `👋 Get set up · ${done} of ${STEPS.length} done`}
        </p>
        {onDismiss && (
          <button onClick={onDismiss} className="text-slate-400 hover:text-slate-700" aria-label="Hide setup checklist" title="Hide (reopen any time from Settings)">
            <X className="size-4" />
          </button>
        )}
      </div>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => {
          const ok = onboarding.steps[s.key];
          return (
            <li key={s.key} className="flex flex-col gap-2 rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
              <div className="flex items-start gap-2">
                {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 size-4 shrink-0 text-slate-300" />}
                <div>
                  <p className={ok ? "text-slate-500" : "font-medium text-slate-800"}>
                    {i + 1}. {s.title}
                  </p>
                  {!ok && <p className="mt-0.5 text-xs text-slate-500">{s.hint}</p>}
                </div>
              </div>
              {!ok && (
                <button onClick={() => onGo(STEP_TARGETS[s.key])} className="inline-flex items-center gap-1 self-start text-xs font-medium text-sky-700 hover:text-sky-900">
                  {s.action} <ArrowRight className="size-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {children}
    </div>
  );
}
