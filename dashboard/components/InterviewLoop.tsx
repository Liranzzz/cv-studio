"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Clock, FileText, Loader2, Mic, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  TRIGGER_CHIPS,
  relativeTo,
  stageLabel,
  stageShort,
  whenLabel,
  type DebriefDraft,
  type Interview,
  type Learning,
  type LoopResponse,
  type Nudge,
} from "@/lib/interviewLoop";
import { INTERVIEW_STAGES, type InterviewStage } from "@/lib/interviewStages";
import { Badge, Button, LinkButton, api } from "./ui";

/**
 * Zero-Calendar-Clutter interview loop (client side). Holds interview timestamps, debrief learnings and the server's
 * nudges at the app level, polls every minute, and routes "Open Prep" / "Log Debrief" clicks to CV Studio.
 * No calendar grid, no calendar events: just a banner at the right moment and a 60-second debrief.
 */
type OpenTarget = "prep" | "debrief";
type OpenRequest = { folder: string; target: OpenTarget; interviewId?: string; n: number };

type Ctx = {
  data: LoopResponse;
  refresh: () => Promise<void>;
  openRequest: OpenRequest | null;
  requestOpen: (folder: string, target: OpenTarget, interviewId?: string) => void;
  clearOpenRequest: () => void;
};

const EMPTY: LoopResponse = { interviews: [], learnings: [], nudges: [] };
const LoopContext = createContext<Ctx | null>(null);

export function InterviewLoopProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<LoopResponse>(EMPTY);
  const [openRequest, setOpenRequest] = useState<OpenRequest | null>(null);
  const refresh = useCallback(async () => {
    try {
      setData(await api<LoopResponse>("/api/interviews"));
    } catch {
      /* the loop is a nice-to-have: never break the dashboard */
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    const onVis = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);
  const requestOpen = useCallback((folder: string, target: OpenTarget, interviewId?: string) => setOpenRequest({ folder, target, interviewId, n: Date.now() }), []);
  const value = useMemo(() => ({ data, refresh, openRequest, requestOpen, clearOpenRequest: () => setOpenRequest(null) }), [data, refresh, openRequest, requestOpen]);
  return <LoopContext.Provider value={value}>{children}</LoopContext.Provider>;
}

export const useInterviewLoop = () => {
  const ctx = useContext(LoopContext);
  if (!ctx) throw new Error("useInterviewLoop needs <InterviewLoopProvider>");
  return ctx;
};
export const useInterviewLoopOptional = () => useContext(LoopContext);

/** The interview to talk about for a company: the next upcoming one, else the latest past one. */
export function companyInterviews(interviews: Interview[], folder: string, now = Date.now()) {
  const mine = interviews.filter((i) => i.folder === folder);
  const upcoming = mine.find((i) => Date.parse(i.endTime) > now) ?? null;
  const needsDebrief = [...mine].reverse().find((i) => !i.debriefed && Date.parse(i.endTime) <= now) ?? null;
  return { mine, upcoming, needsDebrief };
}

// ---------- global banner ----------
const dismissKey = (n: Nudge) => `interview-nudge:${n.kind}:${n.interview.id}:${n.kind === "prep" ? n.window : ""}`;

function readDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem("interview-nudges-dismissed") ?? "[]"));
  } catch {
    return new Set();
  }
}

/** Proactive banner at the top of the dashboard: prep at T-24h / T-2h, debrief from T+5m. Dismissible per session. */
export function InterviewBanner() {
  const loop = useInterviewLoopOptional();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  useEffect(() => setDismissed(readDismissed()), []);
  if (!loop) return null;
  const visible = loop.data.nudges.filter((n) => !dismissed.has(dismissKey(n)));
  if (!visible.length) return null;
  const dismiss = (n: Nudge) => {
    const next = new Set(dismissed).add(dismissKey(n));
    setDismissed(next);
    try {
      sessionStorage.setItem("interview-nudges-dismissed", JSON.stringify([...next]));
    } catch {}
  };
  return (
    <div className="mx-auto max-w-[1600px] space-y-2 px-6 pb-3">
      {visible.slice(0, 3).map((n) => {
        const it = n.interview;
        const company = it.company.replace(/_/g, " ");
        if (n.kind === "debrief") {
          return (
            <div key={dismissKey(n)} className="flex flex-wrap items-center gap-3 rounded-xl bg-violet-50 px-4 py-2.5 text-sm text-violet-950 ring-1 ring-violet-200">
              <span className="flex-1 font-medium">
                📝 How did {company} go? Your {stageShort(it.stage)} interview ended {relativeTo(it.endTime)}. Capture it while it&apos;s fresh.
              </span>
              <Button variant="primary" onClick={() => loop.requestOpen(it.folder, "debrief", it.id)}>
                60-Second Interview Debrief 📝
              </Button>
              <DismissX onClick={() => dismiss(n)} />
            </div>
          );
        }
        const urgent = n.window === "T-2h";
        return (
          <div
            key={dismissKey(n)}
            className={`flex flex-wrap items-center gap-3 rounded-xl px-4 py-2.5 text-sm ring-1 ${urgent ? "bg-amber-50 text-amber-950 ring-amber-300" : "bg-sky-50 text-sky-950 ring-sky-200"}`}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {urgent ? "⏰" : "🎯"} {company} {stageShort(it.stage)} interview {relativeTo(it.startTime)}
                <span className="font-normal opacity-70"> · {whenLabel(it.startTime)}</span>
              </p>
              {n.anchor && <p className="mt-0.5 text-xs opacity-80">Confidence &amp; Focus Anchor: {n.anchor}</p>}
            </div>
            {n.prepReady ? (
              <LinkButton href={n.prepUrl} target="_blank" rel="noreferrer" className="!bg-sky-600 !text-white !ring-sky-600 hover:!bg-sky-700">
                Open Interview Prep 🎯
              </LinkButton>
            ) : (
              <Button variant="primary" onClick={() => loop.requestOpen(it.folder, "prep", it.id)}>
                Generate Prep 🎯
              </Button>
            )}
            {n.cvPdfUrl && (
              <LinkButton href={n.cvPdfUrl} target="_blank" rel="noreferrer">
                Open Sent CV PDF 📄
              </LinkButton>
            )}
            <DismissX onClick={() => dismiss(n)} />
          </div>
        );
      })}
    </div>
  );
}

function DismissX({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-md p-1 opacity-60 hover:bg-black/5 hover:opacity-100" aria-label="Dismiss for this session" title="Dismiss for this session">
      <X className="size-4" />
    </button>
  );
}

// ---------- "+ Log Interview Time" / edit a logged interview ----------
const pad = (n: number) => String(n).padStart(2, "0");
const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * Small popover: date, time, stage. Saves a timestamp only (nothing is added to any calendar).
 * Without `interview` it logs a new round (POST); with one it shows the saved time as a clickable pill and
 * edits that entry in place (PATCH, never a duplicate) or removes it (DELETE).
 */
export function InterviewTimeEditor({
  folder,
  company,
  interview,
  size = "sm",
  label = "+ Log Interview Time",
}: {
  folder: string;
  company: string;
  interview?: Interview | null;
  size?: "sm" | "md";
  label?: string;
}) {
  const loop = useInterviewLoopOptional();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [stage, setStage] = useState<InterviewStage | "">("");
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // Fixed-position popover so table rows / scroll panes (overflow-hidden) never clip it.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  function toggle() {
    if (open) return setOpen(false);
    // Pre-fill from the saved interview (in local time), else tomorrow 10:00 with an automatic stage.
    if (interview) {
      const d = new Date(interview.startTime);
      setDate(toDateInput(d));
      setTime(toTimeInput(d));
      setStage(interview.stage);
    } else {
      setDate(toDateInput(new Date(Date.now() + 86_400_000)));
      setTime("10:00");
      setStage("");
    }
    setError(null);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ top: Math.min(r.bottom + 6, window.innerHeight - 320), left: Math.max(8, Math.min(r.right - 288, window.innerWidth - 296)) });
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);
  if (!loop) return null;

  async function run(kind: "save" | "remove", fn: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      await loop!.refresh();
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function save() {
    const start = new Date(`${date}T${time}`);
    if (Number.isNaN(start.getTime())) return setError("Pick a date and time.");
    return run("save", () =>
      interview
        ? api("/api/interviews", { method: "PATCH", json: { id: interview.id, startTime: start.toISOString(), ...(stage ? { stage } : {}) } })
        : api("/api/interviews", { method: "POST", json: { kind: "interview", folder, company, startTime: start.toISOString(), ...(stage ? { stage } : {}) } }),
    );
  }

  const remove = () => interview && run("remove", () => api("/api/interviews", { method: "DELETE", json: { id: interview.id } }));

  return (
    <div className="relative" ref={ref}>
      {interview ? (
        <button
          onClick={toggle}
          className="group/edit inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700 ring-1 ring-inset ring-violet-200 transition hover:bg-violet-100 hover:ring-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-300"
          title={`${stageLabel(interview.stage)} · ${new Date(interview.startTime).toLocaleString()} (${interview.source === "gmail" ? "from Gmail" : "logged by you"}). Click to edit or remove.`}
        >
          ⏰ {whenLabel(interview.startTime)} · {stageShort(interview.stage)} · {relativeTo(interview.startTime)}
          <Pencil className="size-3 opacity-50 transition group-hover/edit:opacity-100" aria-label="Edit" />
        </button>
      ) : (
        <Button size={size} variant="ghost" onClick={toggle} title={`Log when your next ${company} interview is (no calendar event is created)`}>
          <Clock className="size-3.5" /> {label}
        </Button>
      )}
      {open && pos && (
        <div style={{ top: pos.top, left: pos.left }} className="fixed z-50 w-72 space-y-2.5 rounded-xl bg-white p-3 text-sm shadow-lg ring-1 ring-slate-200" role="dialog" aria-label="Interview time">
          <p className="font-semibold text-slate-900">{interview ? `Edit interview · ${company}` : `Next interview with ${company}`}</p>
          <div className="flex gap-2">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 outline-none focus:border-sky-400" aria-label="Interview date" />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-24 rounded-lg border border-slate-200 px-2 py-1 outline-none focus:border-sky-400" aria-label="Interview time" />
          </div>
          <select value={stage} onChange={(e) => setStage(e.target.value as InterviewStage | "")} className="w-full rounded-lg border border-slate-200 px-2 py-1 outline-none focus:border-sky-400" aria-label="Interview stage">
            {!interview && <option value="">Stage: next round (auto)</option>}
            {INTERVIEW_STAGES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500">
            {interview
              ? "Changing the time resets its reminders. Nothing goes to your calendar."
              : "Timestamp only: you get a prep nudge the day before and 2 hours before, and a debrief nudge after. Nothing goes to your calendar."}
          </p>
          {error && <p className="text-xs text-rose-700">{error}</p>}
          <div className="flex items-center gap-2">
            {interview && (
              <Button size="sm" variant="danger" onClick={remove} disabled={busy !== null} title="Remove this interview entry">
                {busy === "remove" ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Remove
              </Button>
            )}
            <span className="ml-auto" />
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={save} disabled={busy !== null}>
              {busy === "save" && <Loader2 className="size-3.5 animate-spin" />} Save
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Radar row badges: the next interview time (click to edit), "Open Prep 🎯" when it's close, "Log Debrief 📝" once it's over. */
export function InterviewRowBadges({ folder, company, prepAt }: { folder: string; company: string; prepAt: string | null }) {
  const loop = useInterviewLoopOptional();
  if (!loop) return null;
  const { upcoming, needsDebrief } = companyInterviews(loop.data.interviews, folder);
  const soon = upcoming && Date.parse(upcoming.startTime) - Date.now() <= 24 * 3_600_000 && Date.parse(upcoming.startTime) > Date.now();
  return (
    <>
      <InterviewTimeEditor key={upcoming?.id ?? "new"} folder={folder} company={company} interview={upcoming} />
      {soon && (
        <button
          onClick={() => (prepAt ? window.open(`/api/cv/interview-prep?folder=${encodeURIComponent(folder)}`, "_blank", "noreferrer") : loop.requestOpen(folder, "prep", upcoming.id))}
          className="rounded-full focus:outline-none focus:ring-2 focus:ring-sky-300"
          title={prepAt ? "Open the Interview Prep workspace" : "Generate Interview Prep in CV Studio"}
        >
          <Badge tone="sky">Open Prep 🎯</Badge>
        </button>
      )}
      {needsDebrief && (
        <button onClick={() => loop.requestOpen(folder, "debrief", needsDebrief.id)} className="rounded-full focus:outline-none focus:ring-2 focus:ring-violet-300" title="60-second post-interview debrief">
          <Badge tone="fuchsia">Log Debrief 📝</Badge>
        </button>
      )}
    </>
  );
}

// ---------- debrief drawer ----------
const lines = (s: string) => s.split("\n").map((x) => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);

/** "Post-Interview Debrief & Learnings 📝": trigger chips + 3 short inputs, saved to interview_learnings.json. */
export function DebriefDrawer({ folder, company, hasReview, interviewId, onClose }: { folder: string; company: string; hasReview: boolean; interviewId?: string; onClose: () => void }) {
  const loop = useInterviewLoop();
  const { mine, needsDebrief } = companyInterviews(loop.data.interviews, folder);
  const [target, setTarget] = useState<string>(interviewId ?? needsDebrief?.id ?? "");
  const targetInterview = mine.find((i) => i.id === target);
  const [stage, setStage] = useState<InterviewStage>(targetInterview?.stage ?? "hr");
  const [wentWell, setWentWell] = useState("");
  const [stumbled, setStumbled] = useState("");
  const [focus, setFocus] = useState("");
  const [triggers, setTriggers] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "pull" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const past = loop.data.learnings.filter((l) => l.folder === folder);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (t: string) => setTriggers((xs) => (xs.includes(t) ? xs.filter((x) => x !== t) : [...xs, t]));

  async function pull() {
    setBusy("pull");
    setMsg(null);
    try {
      const { draft } = await api<{ draft: DebriefDraft }>("/api/interviews", { method: "POST", json: { kind: "pull-review", folder } });
      setWentWell(draft.wentWell.join("\n"));
      setStumbled(draft.stumbledOn.join("\n"));
      setFocus(draft.nextRoundFocus);
      setTriggers((xs) => [...new Set([...xs, ...draft.communicationTriggers])]);
      setMsg({ ok: true, text: "Pulled from your latest Interview Review. Trim it to what matters, then save." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setMsg(null);
    try {
      await api<{ learning: Learning }>("/api/interviews", {
        method: "POST",
        json: { kind: "learning", folder, company, interviewId: target || undefined, stage, wentWell: lines(wentWell), stumbledOn: lines(stumbled), communicationTriggers: triggers, nextRoundFocus: focus.trim() },
      });
      await loop.refresh();
      setWentWell("");
      setStumbled("");
      setFocus("");
      setTriggers([]);
      setMsg({ ok: true, text: "Saved. Your next Interview Prep will build on it." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    await api("/api/interviews", { method: "DELETE", json: { learningId: id } }).catch(() => {});
    await loop.refresh();
  }

  const area = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-sky-400";
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-xl ring-1 ring-slate-200" role="dialog" aria-label="Post-Interview Debrief & Learnings">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-base font-semibold text-slate-900">Post-Interview Debrief &amp; Learnings 📝</p>
            <p className="text-xs text-slate-500">{company} · 60 seconds, one line per point. Feeds your next Interview Prep.</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <div className="flex gap-2">
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                const it = mine.find((i) => i.id === e.target.value);
                if (it) setStage(it.stage);
              }}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1"
              aria-label="Which interview"
            >
              <option value="">Not a logged interview</option>
              {mine.map((i) => (
                <option key={i.id} value={i.id}>
                  {whenLabel(i.startTime)} · {stageShort(i.stage)}
                  {i.debriefed ? " ✓" : ""}
                </option>
              ))}
            </select>
            <select value={stage} onChange={(e) => setStage(e.target.value as InterviewStage)} className="rounded-lg border border-slate-200 px-2 py-1" aria-label="Stage">
              {INTERVIEW_STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {stageShort(s.id)}
                </option>
              ))}
            </select>
          </div>

          {hasReview && (
            <Button size="sm" variant="secondary" onClick={pull} disabled={busy !== null}>
              {busy === "pull" ? <Loader2 className="size-3.5 animate-spin" /> : <Mic className="size-3.5" />} Pull from Interview Review 🎙️
            </Button>
          )}

          <div>
            <p className="mb-1.5 font-medium text-slate-800">Communication triggers</p>
            <div className="flex flex-wrap gap-1.5">
              {[...new Set([...TRIGGER_CHIPS, ...triggers])].map((t) => (
                <button
                  key={t}
                  onClick={() => toggle(t)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition ${triggers.includes(t) ? "bg-violet-600 text-white ring-violet-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block font-medium text-slate-800">✅ What went well</span>
            <textarea rows={3} value={wentWell} onChange={(e) => setWentWell(e.target.value)} className={area} placeholder={"The Acme migration story landed\nClear answer on why this company"} />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-slate-800">⚠️ Where I stumbled</span>
            <textarea rows={3} value={stumbled} onChange={(e) => setStumbled(e.target.value)} className={area} placeholder={"Pricing strategy question\nNo metric for the onboarding project"} />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-slate-800">🎯 Focus for the next round</span>
            <input value={focus} onChange={(e) => setFocus(e.target.value)} className={area} placeholder="Lead with numbers; prep a pricing trade-off story" />
          </label>
          {msg && <p className={`rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}

          {past.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Earlier debriefs · {company}</p>
              {past.map((l) => (
                <div key={l.id} className="group rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700 ring-1 ring-slate-200">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-900">
                      {l.date} · {stageShort(l.stage)}
                    </span>
                    <button onClick={() => remove(l.id)} className="rounded p-0.5 text-slate-400 opacity-0 hover:text-rose-600 group-hover:opacity-100" aria-label="Delete debrief">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  {l.wentWell.length > 0 && <p className="mt-1">✅ {l.wentWell.join(" · ")}</p>}
                  {l.stumbledOn.length > 0 && <p>⚠️ {l.stumbledOn.join(" · ")}</p>}
                  {l.communicationTriggers.length > 0 && <p>🗣️ {l.communicationTriggers.join(" · ")}</p>}
                  {l.nextRoundFocus && <p>🎯 {l.nextRoundFocus}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" onClick={save} disabled={busy !== null}>
            {busy === "save" && <Loader2 className="size-4 animate-spin" />} Save Debrief
          </Button>
        </div>
      </aside>
    </div>
  );
}

/** Strip above Interview Prep / Interview Review: next interview, log time, debrief. */
export function InterviewLoopStrip({ folder, company, onDebrief }: { folder: string; company: string; onDebrief: () => void }) {
  const loop = useInterviewLoopOptional();
  if (!loop) return null;
  const { upcoming, needsDebrief } = companyInterviews(loop.data.interviews, folder);
  const learned = loop.data.learnings.filter((l) => l.folder === folder).length;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2 text-xs text-slate-600">
      {upcoming ? (
        <>
          <span className="text-slate-500">Next:</span>
          <InterviewTimeEditor key={upcoming.id} folder={folder} company={company} interview={upcoming} />
          <InterviewTimeEditor key="new" folder={folder} company={company} label="+ Add Another Round" />
        </>
      ) : (
        <>
          <span className="text-slate-400">No interview time logged</span>
          <InterviewTimeEditor key="new" folder={folder} company={company} />
        </>
      )}
      <span className="ml-auto inline-flex items-center gap-2">
        {learned > 0 && (
          <span className="inline-flex items-center gap-1 text-slate-500" title="Debriefs feed the next Interview Prep">
            <FileText className="size-3.5" /> {learned} debrief{learned > 1 ? "s" : ""}
          </span>
        )}
        <Button size="sm" variant={needsDebrief ? "primary" : "secondary"} onClick={onDebrief}>
          <Plus className="size-3.5" /> Post-Interview Debrief &amp; Learnings 📝
        </Button>
      </span>
    </div>
  );
}
