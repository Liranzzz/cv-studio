"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Download, FileText, FlaskConical, FolderOpen, Loader2, RefreshCw, Save, X } from "lucide-react";
import { SPACE_NAMED_CV_RE, TRACKER_STATUSES, cvCheckNote, cvRoleLabel, isManualPlaceholder, type CompanyFolder, type TrackerStatus } from "@/lib/types";
import { ManualAiPanel, manualDoneNote } from "./ManualAiPanel";
import { Button, api, relativeTime } from "./ui";
import { InterviewReviewView } from "./InterviewReviewView";
import { useReviewJobsOptional } from "./ReviewJobs";
import { DebriefDrawer, InterviewLoopStrip, useInterviewLoopOptional } from "./InterviewLoop";
import { InterviewPrepView, NO_FOCUS, useInterviewPrep, type PrepFocus } from "./InterviewPrepButton";
import { DocPanel, ExtrasCheckboxes, NO_EXTRAS, type ExtraOptions } from "./DocPanel";
import { LangSelect } from "./LangSelect";
import { DEFAULT_LANG, langName, toLang, type Lang } from "@/lib/languages";

/** `manual`: open the Manual (copy-paste) AI panel for this CV, e.g. after Approve & Generate without an API key. */
export type Selection = { folder: string; cvFile: string; manual?: boolean } | null;

const cvLabel = cvRoleLabel;

/** The company workspace's three views (segmented control under the header). */
/** Lifecycle tabs of an open job: Resume & Cover → Outreach → Interview Prep → Interview Review. */
type View = "cv" | "outreach" | "prep" | "review";

export function StudioTab({ folders, selection, onSelect, onStatusChange, onFoldersChanged, onLoadSample, sampleBusy = false }: {
  folders: CompanyFolder[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  onStatusChange: (folder: string, status: TrackerStatus | "") => Promise<unknown>;
  onFoldersChanged: () => unknown;
  onLoadSample?: () => void; // "Load Sample Job (Sandbox)"
  sampleBusy?: boolean;
}) {
  const generated = folders.filter((f) => f.hasMd);
  // Tab 2 is the Drafts stage of the funnel; submitted applications' CVs stay reachable in a collapsed group.
  const draftCvs = generated.filter((f) => f.status === "Draft");
  const appliedCvs = generated.filter((f) => f.status !== "Draft");
  // Collapsed only on first load (a clean list); once opened, or once a submitted job is selected, it stays open.
  const [showApplied, setShowApplied] = useState(false);
  const current = folders.find((f) => f.name === selection?.folder) ?? null;
  useEffect(() => {
    if (current && current.status !== "Draft") setShowApplied(true);
  }, [current?.name, current?.status]);
  const isDraft = current?.status === "Draft";
  // "Did you submit?" prompt: shown after Download PDF / Open Job Posting while the folder is still a Draft.
  const [askFor, setAskFor] = useState<string | null>(null);
  const promptAfter = () => {
    if (isDraft && current) setAskFor(current.name);
  };
  // After "Mark as Applied" the job stays open (it used to jump to the next draft and vanish into the collapsed
  // "Submitted applications" group); a compact next-steps bar points to Outreach / Interview Prep / Interview Review.
  const [justApplied, setJustApplied] = useState<string | null>(null);
  const markApplied = async () => {
    if (!current) return;
    setAskFor(null);
    setJustApplied(current.name);
    await onStatusChange(current.name, "Applied"); // also listed in Applied & Cooldown Radar (the page shows a banner)
  };
  const [markdown, setMarkdown] = useState("");
  const [saved, setSaved] = useState("");
  const [extras, setExtras] = useState<ExtraOptions>(NO_EXTRAS); // unchecked by default, reset after each run
  const [docVersion, setDocVersion] = useState(0); // bump to reload the document panels
  const [hasPdf, setHasPdf] = useState(false);
  const [pdfVersion, setPdfVersion] = useState(0);
  const [busy, setBusy] = useState<"load" | "save" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Regenerate: the CV ("folder/file") currently being regenerated.
  const [regen, setRegen] = useState<{ key: string } | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null); // "folder/cvFile" whose Manual AI panel is open
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const loadedKeyRef = useRef<string | null>(null); // which CV the editor currently shows

  // "Edit JD" drawer for the selected folder's job_description.txt.
  type JdState = { folder: string; text: string; saved: string; source: string | null; notice: string | null };
  const [jd, setJd] = useState<JdState | null>(null);
  const [jdBusy, setJdBusy] = useState<"load" | "save" | null>(null);
  const jdOpen = jd !== null && jd.folder === selection?.folder;

  const [view, setView] = useState<View>("cv");
  // Floating banner "Open →": the page selects the folder; open its Interview Review view once it is current.
  const reviewJobs = useReviewJobsOptional();
  const openReq = reviewJobs?.openRequest;
  useEffect(() => {
    if (openReq && openReq.folder === selection?.folder) {
      setView("review");
      reviewJobs?.clearOpenRequest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openReq, selection?.folder]);
  const [menuOpen, setMenuOpen] = useState(false); // "Actions ▾"
  const menuRef = useRef<HTMLDivElement>(null);
  const [docExists, setDocExists] = useState<{ cover: boolean; note: boolean }>({ cover: false, note: false });
  const onCoverExists = useCallback((e: boolean) => setDocExists((d) => (d.cover === e ? d : { ...d, cover: e })), []);
  const onNoteExists = useCallback((e: boolean) => setDocExists((d) => (d.note === e ? d : { ...d, note: e })), []);
  // Output languages: Settings' defaults (cv_language / prep_language), overridable per job here (kept in memory).
  const [langDefaults, setLangDefaults] = useState<{ cv: Lang; prep: Lang }>({ cv: DEFAULT_LANG, prep: DEFAULT_LANG });
  const [cvLangFor, setCvLangFor] = useState<Record<string, Lang>>({});
  const [prepLangFor, setPrepLangFor] = useState<Record<string, Lang>>({});
  useEffect(() => {
    api<{ config: { cv_language?: string; prep_language?: string } }>("/api/settings")
      .then((s) => setLangDefaults({ cv: toLang(s.config.cv_language), prep: toLang(s.config.prep_language) }))
      .catch(() => {});
  }, []);
  const folderKey = selection?.folder ?? "";
  const cvLang = cvLangFor[folderKey] ?? langDefaults.cv;
  const prepLang = prepLangFor[folderKey] ?? langDefaults.prep;
  const setCvLang = (l: Lang) => setCvLangFor((m) => ({ ...m, [folderKey]: l }));
  const setPrepLang = (l: Lang) => setPrepLangFor((m) => ({ ...m, [folderKey]: l }));
  const [focusFor, setFocusFor] = useState<Record<string, PrepFocus>>({}); // interview stage + interviewer note, per job
  const prepFocus = focusFor[folderKey] ?? NO_FOCUS;
  const setPrepFocus = (f: PrepFocus) => setFocusFor((m) => ({ ...m, [folderKey]: f }));
  const cvLangPicker = (
    <LangSelect value={cvLang} onChange={setCvLang} label="CV, cover letter & outreach language" title={`CV, cover letter & outreach note language: ${langName(cvLang)}`} />
  );

  const prep = useInterviewPrep({
    folder: current?.name ?? "",
    company: current?.name.replace(/_/g, " ") ?? "",
    prepAt: current?.prepAt ?? null,
    onChanged: () => void onFoldersChanged(),
  });

  // Opening a job lands on the tab for its stage (every other tab stays one click away): drafts on Resume & Cover,
  // Applied on Outreach, Interviewing on Interview Prep, closed ones (Rejected / Archived) on Interview Review when a
  // review exists. Doc counts reload with the panels.
  const [resumePane, setResumePane] = useState<"cv" | "cover">("cv");
  const stageView = (f: CompanyFolder | null): View => {
    if (!f || f.status === "Draft") return "cv";
    if (f.status === "Interviewing") return "prep";
    if (f.status === "Rejected" || f.status === "Archived") return (reviewJobs?.info[f.name]?.reviews?.length ?? 0) > 0 ? "review" : "cv";
    return "outreach"; // Applied (and legacy entries without a status)
  };
  useEffect(() => {
    // Marking the open job Applied keeps the current tab (the CV stays in view); only a newly opened job jumps.
    if (justApplied !== selection?.folder) {
      setView(stageView(current));
      setJustApplied(null); // the next-steps bar belongs to the job that was just marked
    }
    setResumePane("cv");
    setDocExists({ cover: false, note: false });
    setMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection?.folder]);

  // Interview loop: "Generate Prep" / "Log Debrief" land on Interview Prep (declared after the stage effect so it wins).
  const loop = useInterviewLoopOptional();
  const loopReq = loop?.openRequest;
  const [debrief, setDebrief] = useState<{ folder: string; interviewId?: string } | null>(null);
  useEffect(() => {
    if (loopReq && loopReq.folder === selection?.folder) {
      setView("prep");
      if (loopReq.target === "debrief") setDebrief({ folder: loopReq.folder, interviewId: loopReq.interviewId });
      loop?.clearOpenRequest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopReq, selection?.folder]);

  // The Actions menu closes on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Default to the newest Draft (or, with no drafts, the newest CV).
  useEffect(() => {
    const first = draftCvs[0] ?? generated[0];
    if (!selection && first) onSelect({ folder: first.name, cvFile: first.cvFiles[0] });
  }, [selection, draftCvs, generated, onSelect]);

  const load = useCallback(async (s: NonNullable<Selection>) => {
    loadedKeyRef.current = `${s.folder}/${s.cvFile}`;
    setMessage(null);
    if (!s.cvFile) {
      // Opened from Applied Radar for a folder with no tailored .md CV: the other tabs still work.
      setMarkdown("");
      setSaved("");
      setHasPdf(false);
      setMessage({ tone: "error", text: "No tailored CV (.md) in this folder. Interview Prep, Interview Review and Outreach still work." });
      return;
    }
    setBusy("load");
    try {
      const data = await api<{ markdown: string; hasPdf: boolean }>(
        `/api/cv?folder=${encodeURIComponent(s.folder)}&file=${encodeURIComponent(s.cvFile)}`,
      );
      setMarkdown(data.markdown);
      setSaved(data.markdown);
      setHasPdf(data.hasPdf);
      setPdfVersion(Date.now());
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    if (selection?.manual) setManualFor(`${selection.folder}/${selection.cvFile}`);
  }, [selection]);

  useEffect(() => {
    // Skip when this CV is already loaded (e.g. regenerate loaded the new file itself before selecting it).
    if (selection && loadedKeyRef.current !== `${selection.folder}/${selection.cvFile}`) load(selection);
  }, [selection, load]);

  async function saveAndRender() {
    if (!selection) return;
    setBusy("save");
    setMessage(null);
    try {
      const res = await api<{ pages: number | null }>("/api/cv", { method: "PUT", json: { folder: selection.folder, file: selection.cvFile, markdown } });
      setSaved(markdown);
      setHasPdf(true);
      setPdfVersion(Date.now());
      setMessage({ tone: "ok", text: `Saved and PDF re-rendered${res.pages ? ` (${res.pages} pages)` : ""}.` });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function openJd(notice: string | null = null) {
    if (!selection) return;
    const folder = selection.folder;
    setJdBusy("load");
    try {
      const data = await api<{ text: string; source: string | null }>(`/api/jd?folder=${encodeURIComponent(folder)}`);
      setJd({ folder, text: data.text, saved: data.text, source: data.source, notice });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setJdBusy(null);
    }
  }

  async function saveJd(): Promise<boolean> {
    if (!jd) return false;
    setJdBusy("save");
    try {
      await api("/api/jd", { method: "PUT", json: { folder: jd.folder, text: jd.text } });
      setJd({ ...jd, saved: jd.text, source: "folder", notice: null });
      return true;
    } catch (e) {
      setJd({ ...jd, notice: (e as Error).message });
      return false;
    } finally {
      setJdBusy(null);
    }
  }

  async function regenerate() {
    if (!selection) return;
    const target = selection;
    const legacy = !SPACE_NAMED_CV_RE.test(target.cvFile);
    const unsaved = markdown !== saved ? "\n\nYou also have unsaved edits in the editor, which will be lost." : "";
    const where = legacy ? `\n\nThe new CV is saved as "<Name> CV <Role>.md/.pdf"; ${target.cvFile} stays on disk untouched.` : "";
    if (!window.confirm(`Overwrite current tailored CV with a freshly generated version?${where}${unsaved}`)) return;

    setRegen({ key: `${target.folder}/${target.cvFile}` });
    setMessage(null);
    try {
      const res = await fetch("/api/cv/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: target.folder, cvFile: target.cvFile, ...extras, lang: cvLang }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 422 && data.needsJd) {
        setRegen(null);
        await openJd(`No job description is saved for ${target.folder.replace(/_/g, " ")} yet. Paste it here, then Save & Regenerate CV.`);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
      setRegen(null);
      if (data.manual) {
        // No AI provider connected: hand over to copy-paste mode; nothing has been overwritten.
        setManualFor(`${target.folder}/${target.cvFile}`);
        setMessage({ tone: "ok", text: "Manual AI mode: copy the prompt into any AI chat and paste the reply above. Your current CV stays as it is until then." });
        return;
      }
      setExtras(NO_EXTRAS);
      if (data.generated?.length) setDocVersion((v) => v + 1);
      onFoldersChanged(); // the sidebar picks up a newly named file
      const cur = selectionRef.current;
      if (cur && cur.folder === target.folder && cur.cvFile === target.cvFile) {
        const next = { folder: target.folder, cvFile: data.cvFile as string };
        await load(next); // refresh editor + PDF preview (the new file, if it was renamed)
        if (next.cvFile !== target.cvFile) onSelect(next);
        const pages = data.pages ? ` (${data.pages} pages)` : "";
        const docs = (data.generated as string[] | undefined)?.length
          ? ` Also generated: ${(data.generated as string[]).map((k) => (k === "cover" ? "Cover_Letter.md" : "Personal_Note.md")).join(", ")}.`
          : "";
        const errors = (data.errors as string[] | undefined)?.length ? ` Not generated: ${(data.errors as string[]).join("; ")}` : "";
        const check = cvCheckNote(data.validation);
        setMessage({
          tone: errors || (data.validation && !data.validation.ok) ? "error" : "ok",
          text: (next.cvFile !== target.cvFile
            ? `Regenerated as "${next.cvFile}"${pages}. The original ${target.cvFile} is unchanged.`
            : `Regenerated with the updated Master CV${pages}.`) + docs + errors + check,
        });
      }
    } catch (e) {
      setRegen(null);
      setMessage({ tone: "error", text: `Regenerate failed: ${(e as Error).message}` });
    }
  }

  const dirty = markdown !== saved;
  const pdfUrl = selection
    ? `/api/pdf?folder=${encodeURIComponent(selection.folder)}&file=${encodeURIComponent(selection.cvFile)}&v=${pdfVersion}`
    : "";

  const company = current?.name.replace(/_/g, " ") ?? "";

  const sampleButton = onLoadSample && (
    <Button variant="secondary" onClick={onLoadSample} disabled={sampleBusy} title="Adds a fictional job posting and tailors your Master CV to it (one AI request)">
      {sampleBusy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />} {sampleBusy ? "Tailoring sample…" : "Load Sample Job (Sandbox)"}
    </Button>
  );

  const cvItem = (f: CompanyFolder, cvFile: string) => {
    const active = selection?.folder === f.name && selection.cvFile === cvFile;
    return (
      <button
        key={f.name + cvFile}
        onClick={() => onSelect({ folder: f.name, cvFile })}
        className={`w-full rounded-lg px-3 py-2 text-left transition ${active ? "bg-sky-50 ring-1 ring-sky-200" : "hover:bg-slate-50"}`}
      >
        <div className="truncate text-sm font-medium text-slate-900">{f.name.replace(/_/g, " ")}</div>
        <div className="truncate text-xs text-slate-500">
          {cvLabel(cvFile)} · {f.status === "Draft" ? relativeTime(f.lastModified) : `${f.status ?? "Applied"} ${f.appliedAt ?? ""}`}
        </div>
      </button>
    );
  };
  const regenKey = selection ? `${selection.folder}/${selection.cvFile}` : "";
  const regenerating = regen?.key === regenKey;
  const jdDirty = jdOpen && jd.text !== jd.saved;
  const downloadUrl = `${pdfUrl}&download=1`;

  // Nothing generated yet: explain the studio and offer the sandbox instead of an empty editor.
  if (generated.length === 0 && !selection) {
    return (
      <div className="rounded-xl bg-white px-6 py-12 text-center ring-1 ring-slate-200">
        <p className="text-base font-semibold text-slate-900">No tailored CVs yet</p>
        <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500">
          Approve a role in Daily Triage and CV Studio tailors your Master CV to it. Here you review and edit the Markdown, check the PDF preview, and draft an optional
          cover letter or outreach note. Want to see it first? Try a fictional sample job: it uses one AI request, and you can delete its folder afterwards.
        </p>
        <div className="mt-5 flex justify-center">{sampleButton}</div>
      </div>
    );
  }

  const ready = (title: string) => (
    <span className="inline-flex size-4 items-center justify-center rounded-full bg-emerald-500 text-[10px] font-bold text-white" title={title} aria-label={title}>
      ✓
    </span>
  );
  const savedReviews = current ? (reviewJobs?.info[current.name]?.reviews ?? []) : [];
  const completeReviews = savedReviews.filter((r) => r.report && (r.status ?? "complete") === "complete").length;
  const reviewJob = current ? reviewJobs?.jobs[current.name] : undefined;
  const tabs: { id: View; label: string; badge: React.ReactNode }[] = [
    {
      id: "cv",
      label: "📄 Resume & Cover",
      badge: dirty ? <span className="size-1.5 rounded-full bg-amber-500" title="Unsaved edits" /> : hasPdf ? ready(docExists.cover ? "CV PDF and cover letter ready" : "CV PDF ready") : null,
    },
    { id: "outreach", label: "✉️ Outreach", badge: docExists.note ? ready("Outreach note written") : null },
    {
      id: "prep",
      label: "🎯 Interview Prep",
      badge: prep.busy ? <Loader2 className="size-3.5 animate-spin text-indigo-500" aria-label="Building" /> : prep.readyAt ? ready("Interview prep ready") : null,
    },
    {
      id: "review",
      label: "🎙️ Interview Review",
      badge: reviewJob?.busy ? (
        <Loader2 className="size-3.5 animate-spin text-indigo-500" aria-label="Working" />
      ) : completeReviews ? (
        ready(`${completeReviews} saved review${completeReviews > 1 ? "s" : ""}`)
      ) : savedReviews.length ? (
        <span className="size-1.5 rounded-full bg-amber-500" title="A review is waiting for the speaker check or the report" />
      ) : null,
    },
  ];

  const statusPill = current &&
    (isDraft ? (
      <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-200" title="Not applied yet, no cooldown">
        Draft
      </span>
    ) : (
      <span
        className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200"
        title={current.appliedAt ? `Applied ${current.appliedAt}` : undefined}
      >
        {current.status === "Applied" || current.status === null ? "Applied ✓" : current.status}
        {current.appliedAt ? ` · ${new Date(`${current.appliedAt}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}
      </span>
    ));

  return (
    <div className="flex h-[calc(100vh-9.5rem)] flex-col gap-3">
      {current && (
        <div className="space-y-3">
          <header className="flex items-center justify-between gap-4 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200">
            <div className="flex min-w-0 items-center gap-3">
              <Button variant="ghost" className="w-9 px-0" onClick={() => api("/api/open", { method: "POST", json: { folder: current.name } })} title="Open the company folder in Finder" aria-label="Open the company folder in Finder">
                <FolderOpen className="size-4" />
              </Button>
              <h2 className="truncate text-lg font-semibold text-slate-900" title={company}>
                {company}
              </h2>
              {statusPill}
              {current.jobUrl && (
                <a href={current.jobUrl} target="_blank" rel="noreferrer" onClick={promptAfter} className="shrink-0 whitespace-nowrap text-sm font-medium text-sky-700 hover:text-sky-900 hover:underline">
                  Open Job Posting ↗
                </a>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={current.status ?? ""}
                  onChange={(e) => {
                    setAskFor(null);
                    setJustApplied(e.target.value === "Applied" ? current.name : null);
                    onStatusChange(current.name, e.target.value as TrackerStatus | "");
                  }}
                  className="h-9 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 outline-none focus:border-sky-400"
                  aria-label="Application status"
                >
                  {current.status === null && <option value="">Applied (legacy)</option>}
                  {TRACKER_STATUSES.map((st) => (
                    <option key={st}>{st}</option>
                  ))}
                </select>
                {isDraft && (
                  <Button variant="success" onClick={markApplied}>
                    <CheckCircle2 className="size-4" /> Mark as Applied ✅
                  </Button>
                )}
              </div>

              {hasPdf ? (
                <a
                  href={downloadUrl}
                  onClick={promptAfter}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  <Download className="size-4" /> Download PDF
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex h-9 shrink-0 cursor-not-allowed items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 text-sm font-semibold text-white opacity-40"
                  title="No PDF yet. Click Save & Re-render PDF in the Tailored CV view first."
                >
                  <Download className="size-4" /> Download PDF
                </button>
              )}

              <div className="relative" ref={menuRef}>
                <Button onClick={() => setMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={menuOpen}>
                  {regenerating || jdBusy === "load" ? <Loader2 className="size-4 animate-spin" /> : null}
                  Actions <ChevronDown className={`size-4 transition ${menuOpen ? "rotate-180" : ""}`} />
                </Button>
                {menuOpen && (
                  <div role="menu" aria-label="Actions" className="absolute right-0 top-full z-30 mt-1.5 w-64 rounded-xl bg-white p-1.5 shadow-lg ring-1 ring-slate-200">
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (jdOpen) setJd(null);
                        else openJd();
                      }}
                      disabled={jdBusy === "load"}
                      className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      title="View or edit this company's job_description.txt"
                    >
                      <FileText className="size-4 text-slate-400" /> {jdOpen ? "Close JD Editor" : "Edit JD"}
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setView("cv");
                        regenerate();
                      }}
                      disabled={regen !== null || busy !== null}
                      className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      title="Re-run the AI tailoring with the current Master_CV.md, CLAUDE.md and style.css"
                    >
                      {regenerating ? <Loader2 className="size-4 animate-spin text-slate-400" /> : <RefreshCw className="size-4 text-slate-400" />}
                      {regenerating ? "Regenerating…" : "Regenerate CV"}
                    </button>
                    <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-100 px-2 py-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Language</span>
                      {cvLangPicker}
                    </div>
                    <div className="border-t border-slate-100 px-2 pb-1 pt-2">
                      <p className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Also generate with the CV</p>
                      <ExtrasCheckboxes compact value={extras} onChange={setExtras} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          <nav className="inline-flex gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Company workspace">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={view === t.id}
                onClick={() => setView(t.id)}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  view === t.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
                {t.badge}
              </button>
            ))}
          </nav>

          {jdOpen && (
            <div className="space-y-2 rounded-xl bg-white p-3 ring-1 ring-slate-200">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  job_description.txt{" "}
                  <span className="font-normal normal-case tracking-normal">
                    {jd.source === "folder" ? "· saved in this folder" : jd.source === "candidates" ? "· from the scan (not saved to the folder yet)" : "· none yet"}
                    {jdDirty && <span className="text-amber-600"> · unsaved</span>}
                  </span>
                </p>
                <button onClick={() => setJd(null)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close JD editor">
                  <ChevronUp className="size-4" />
                </button>
              </div>
              {jd.notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{jd.notice}</p>}
              <textarea
                value={jd.text}
                onChange={(e) => setJd({ ...jd, text: e.target.value })}
                rows={10}
                placeholder="Paste the full job description here…"
                spellCheck={false}
                className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 outline-none focus:border-sky-400 focus:bg-white"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={saveJd} disabled={jdBusy !== null || !jd.text.trim() || (!jdDirty && jd.source === "folder")}>
                  {jdBusy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save JD
                </Button>
                <Button
                  variant="primary"
                  disabled={jdBusy !== null || regen !== null || busy !== null || jd.text.trim().length < 100}
                  onClick={async () => {
                    if (await saveJd()) await regenerate();
                  }}
                >
                  {regenerating ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  {regenerating ? "Regenerating with updated Master CV..." : "Save & Regenerate CV 🔄"}
                </Button>
                <span className="text-xs text-slate-500">Saved to {jd.folder}/job_description.txt</span>
              </div>
            </div>
          )}

          {justApplied === current.name && !isDraft && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50 px-4 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200" role="status">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
              <span className="font-medium">Applied to {company}. Next steps:</span>
              {(
                [
                  ["outreach", "✉️ Write an outreach note"],
                  ["prep", "🎯 Prepare for the interview"],
                  ["review", "🎙️ Review an interview"],
                ] as [View, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition ${view === id ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-emerald-800 ring-emerald-200 hover:bg-emerald-100"}`}
                >
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => setJustApplied(null)} className="ml-auto rounded-md p-1 text-emerald-700 hover:bg-emerald-100" aria-label="Dismiss next steps">
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {askFor === current.name && isDraft && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-sky-50 px-4 py-2.5 text-sm text-sky-900 ring-1 ring-sky-200">
              <span className="flex-1 font-medium">Did you submit your application to {company}?</span>
              <Button variant="primary" onClick={markApplied}>
                Yes, Mark Applied
              </Button>
              <Button variant="secondary" onClick={() => setAskFor(null)}>
                Not yet
              </Button>
            </div>
          )}
        </div>
      )}

    <div className="grid min-h-0 flex-1 grid-cols-[15rem_1fr] gap-4">
      <aside className="overflow-y-auto rounded-xl bg-white p-2 ring-1 ring-slate-200">
        <p className="px-2 pb-2 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-400">📝 Drafts · awaiting submission ({draftCvs.length})</p>
        {draftCvs.length === 0 && (
          <div className="space-y-2 px-3 pb-2 text-xs text-slate-500">
            <p>No drafts. Approve a role in Daily Triage to create one.</p>
            {sampleButton}
          </div>
        )}
        {draftCvs.flatMap((f) => f.cvFiles.map((cvFile) => cvItem(f, cvFile)))}

        {appliedCvs.length > 0 && (
          <>
            <button
              onClick={() => setShowApplied((v) => !v)}
              className="mt-3 flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-400 hover:bg-slate-50"
            >
              Submitted applications ({appliedCvs.length})
              <ChevronUp className={`size-3.5 transition ${showApplied ? "" : "rotate-180"}`} />
            </button>
            {showApplied && appliedCvs.flatMap((f) => f.cvFiles.map((cvFile) => cvItem(f, cvFile)))}
          </>
        )}
      </aside>

      {/* All four views stay mounted (only hidden) so unsaved edits and running work survive switching tabs. */}
      <div className={`min-h-0 grid-cols-2 gap-4 ${view === "cv" || !current ? "grid" : "hidden"}`} role="tabpanel" aria-label="Tailored CV">
      <section className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
        {selection && (
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex gap-1 rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Resume or cover letter">
              {(
                [
                  ["cv", "Tailored CV", false],
                  ["cover", "Cover Letter", docExists.cover],
                ] as ["cv" | "cover", string, boolean][]
              ).map(([id, label, has]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={resumePane === id}
                  onClick={() => setResumePane(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${resumePane === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {label}
                  {has && <span className="size-1.5 rounded-full bg-emerald-500" />}
                </button>
              ))}
            </div>
            {resumePane === "cover" && cvLangPicker}
          </div>
        )}
        {selection && (
          <div className={resumePane === "cover" ? "block" : "hidden"}>
            <DocPanel key={`cover-${selection.folder}`} kind="cover" folder={selection.folder} cvFile={selection.cvFile} version={docVersion} lang={cvLang} onExistsChange={onCoverExists} />
          </div>
        )}
        <div className={`flex min-h-0 flex-1 flex-col gap-3 ${resumePane === "cv" ? "" : "hidden"}`}>
        {selection && busy !== "load" && (isManualPlaceholder(saved) || manualFor === `${selection.folder}/${selection.cvFile}`) && (
          <ManualAiPanel
            key={`manual-${selection.folder}/${selection.cvFile}`}
            folder={selection.folder}
            cvFile={selection.cvFile}
            lang={cvLang}
            onClose={isManualPlaceholder(saved) ? undefined : () => setManualFor(null)}
            onDone={async (r) => {
              setManualFor(null);
              onFoldersChanged();
              const next = { folder: selection.folder, cvFile: r.cvFile };
              await load(next);
              if (next.cvFile !== selection.cvFile) onSelect(next);
              setMessage({ tone: r.validation && !r.validation.ok ? "error" : "ok", text: manualDoneNote(r) });
            }}
          />
        )}

        <div className="flex min-h-[18rem] flex-1 flex-col rounded-xl bg-white ring-1 ring-slate-200">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <p className="truncate font-mono text-xs text-slate-500">
              {selection?.folder}/{selection?.cvFile} {dirty && <span className="text-amber-600">· unsaved</span>}
            </p>
            <Button variant="primary" onClick={saveAndRender} disabled={busy !== null || regenerating}>
              {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save &amp; Re-render PDF
            </Button>
          </div>
          <textarea
            value={markdown}
            onChange={(e) => setMarkdown(e.target.value)}
            readOnly={regenerating}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none rounded-b-xl p-4 font-mono text-[13px] leading-relaxed text-slate-800 outline-none"
          />
        </div>
        </div>
        {message && (
          <p className={`rounded-lg px-3 py-2 text-sm ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{message.text}</p>
        )}
      </section>

      <section className="min-h-0 overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200">
        {busy === "load" ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
          </div>
        ) : hasPdf ? (
          <iframe key={pdfUrl} src={pdfUrl} title="CV PDF preview" className="h-full w-full" />
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm text-slate-500">
            No PDF yet. Click &quot;Save &amp; Re-render PDF&quot; to create one.
          </div>
        )}
      </section>
      </div>

      {current && (
        <div className={`min-h-0 flex-col rounded-xl bg-slate-50 ring-1 ring-slate-200 ${view === "prep" ? "flex" : "hidden"}`} role="tabpanel" aria-label="Interview Prep">
          <InterviewLoopStrip folder={current.name} company={company} onDebrief={() => setDebrief({ folder: current.name })} />
          <div className="min-h-0 flex-1">
            <InterviewPrepView prep={prep} company={company} lang={prepLang} onLangChange={setPrepLang} focus={prepFocus} onFocusChange={setPrepFocus} />
          </div>
        </div>
      )}

      {current && (
        <div className={`min-h-0 flex-col rounded-xl bg-slate-50 ring-1 ring-slate-200 ${view === "review" ? "flex" : "hidden"}`} role="tabpanel" aria-label="Interview Review">
          <InterviewLoopStrip folder={current.name} company={company} onDebrief={() => setDebrief({ folder: current.name })} />
          <div className="min-h-0 flex-1">
            <InterviewReviewView key={current.name} folder={current.name} company={company} active={view === "review"} />
          </div>
        </div>
      )}

      {selection && (
        <div className={`min-h-0 overflow-y-auto ${view === "outreach" ? "block" : "hidden"}`} role="tabpanel" aria-label="Outreach">
          <div className="mx-auto max-w-3xl space-y-4 pb-4">
            <div className="flex items-start justify-between gap-4">
              <p className="text-sm text-slate-500">
                A short personal note for the recruiter or hiring manager at {company || "this company"} (LinkedIn DM or email), written from the tailored CV and the job
                description. Generate it on demand, edit, then copy it into your message.
              </p>
              {cvLangPicker}
            </div>
            <DocPanel key={`note-${selection.folder}`} kind="note" folder={selection.folder} cvFile={selection.cvFile} version={docVersion} lang={cvLang} onExistsChange={onNoteExists} />
          </div>
        </div>
      )}
    </div>
    {prep.dialog}
    {debrief && current && debrief.folder === current.name && (
      <DebriefDrawer key={`${debrief.folder}:${debrief.interviewId ?? ""}`} folder={current.name} company={company} hasReview={completeReviews > 0} interviewId={debrief.interviewId} onClose={() => setDebrief(null)} />
    )}
    </div>
  );
}
