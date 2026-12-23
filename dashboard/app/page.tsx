"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Briefcase, Check, FileText, Loader2, Radar, RefreshCw, Settings, Terminal, Undo2, X } from "lucide-react";
import { cvCheckNote, urlKey, type CvCheck } from "@/lib/types";
import type { CandidatesResponse, CompanyFolder, Job, RejectedJob, TrackerStatus } from "@/lib/types";
import { RadarTab } from "@/components/RadarTab";
import { SettingsTab, goToSection } from "@/components/SettingsTab";
import { SetupChecklist, type Onboarding } from "@/components/SetupChecklist";
import { SAMPLE_JOB } from "@/lib/sampleJob";
import { StudioTab, type Selection } from "@/components/StudioTab";
import { useReviewJobs } from "@/components/ReviewJobs";
import { InterviewBanner, useInterviewLoop } from "@/components/InterviewLoop";
import { TriageTab, type GenState } from "@/components/TriageTab";
import { NO_EXTRAS, type ExtraOptions } from "@/components/DocPanel";
import { Button, LogoMark, api, relativeTime } from "@/components/ui";

type Tab = "triage" | "studio" | "radar" | "settings";

const PROJECT_REPO = "https://github.com/Liranzzz/cv-studio";
const FEEDBACK_MAIL = "mailto:liranzzz@gmail.com?subject=CV%20Studio%20Feedback";
const SETUP_DISMISSED_KEY = "cvstudio.setupChecklistDismissed";
type AppConfig = { linkedinUrl: string; feedbackRepoUrl: string; fullName: string; onboarding: Onboarding };

export default function Home() {
  const [tab, setTab] = useState<Tab>("triage");
  const [data, setData] = useState<CandidatesResponse | null>(null);
  const [folders, setFolders] = useState<CompanyFolder[]>([]);
  const [gen, setGen] = useState<Record<string, GenState>>({});
  const [selection, setSelection] = useState<Selection>(null);
  const [scanning, setScanning] = useState(false);
  const [scanLog, setScanLog] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [toast, setToast] = useState<{ job: Job } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [rejected, setRejected] = useState<RejectedJob[]>([]);
  const [extras, setExtras] = useState<ExtraOptions>(NO_EXTRAS); // Triage: also generate a cover letter / outreach note
  // Top banner for funnel moves ("CV generated … moved to Drafts & CV Studio").
  const [banner, setBanner] = useState<{ text: string; error?: boolean; action?: { label: string; run: () => void } } | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showBanner = useCallback((b: NonNullable<typeof banner>) => {
    clearTimeout(bannerTimer.current);
    setBanner(b);
    bannerTimer.current = setTimeout(() => setBanner(null), 12000);
  }, []);
  const logRef = useRef<HTMLPreElement>(null);

  const loadCandidates = useCallback(
    () =>
      api<CandidatesResponse>("/api/candidates").then((d) => {
        setData(d);
        return d;
      }),
    [],
  );
  const loadFolders = useCallback(() => api<CompanyFolder[]>("/api/folders").then(setFolders), []);
  const loadRejected = useCallback(() => api<RejectedJob[]>("/api/reject").then(setRejected), []);
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [setupDismissed, setSetupDismissed] = useState(true); // read from localStorage after mount (no hydration mismatch)
  useEffect(() => setSetupDismissed(localStorage.getItem(SETUP_DISMISSED_KEY) === "1"), []);
  const openSettingsAt = (sectionId: string) => {
    goToSection(sectionId);
    setTab("settings");
  };
  const loadConfig = useCallback(() => api<AppConfig>("/api/config").then(setAppConfig).catch(() => {}), []);

  useEffect(() => {
    loadCandidates();
    loadFolders();
    loadRejected();
    loadConfig();
  }, [loadCandidates, loadFolders, loadRejected, loadConfig]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [scanLog]);

  async function runScan() {
    setScanning(true);
    setScanLog("");
    try {
      const res = await fetch("/api/scan", { method: "POST" });
      if (!res.body) throw new Error(await res.text());
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        setScanLog((log) => (log ?? "") + decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      setScanLog((log) => (log ?? "") + `\n${(e as Error).message}\n`);
    } finally {
      setScanning(false);
      setStopping(false);
      await Promise.all([loadCandidates(), loadFolders(), loadRejected()]);
    }
  }

  /** Stop Scan: SIGTERM to fetch_jobs.py, which saves the matches found so far; the stream then ends and the list refreshes. */
  async function stopScan() {
    setStopping(true);
    setScanLog((log) => (log ?? "") + "\n⏹ Stopping… keeping the matches found so far.\n");
    try {
      await api("/api/scan/stop", { method: "POST" });
    } catch (e) {
      setStopping(false);
      setScanLog((log) => (log ?? "") + `${(e as Error).message}\n`);
    }
  }

  async function generate(job: Job): Promise<{ folder: string; cvFile: string } | null> {
    setGen((g) => ({ ...g, [job.id]: { status: "generating" } }));
    try {
      const res = await api<{ folder: string; cvFile: string; generated: string[]; errors: string[]; validation: CvCheck; manual?: boolean }>("/api/generate", {
        method: "POST",
        json: { id: job.id, ...extras },
      });
      // The company is now a Draft: the job leaves Daily Triage for Drafts & CV Studio.
      setData((d) => (d ? { ...d, jobs: d.jobs.filter((j) => j.id !== job.id) } : d));
      setGen(({ [job.id]: _done, ...rest }) => rest);
      await loadFolders(); // updates the Drafts tab count right away
      if (res.manual) {
        // No AI provider connected: the folder + JD are ready; CV Studio walks through copy-paste tailoring.
        openEditor(res.folder, res.cvFile, true);
        showBanner({ text: `📋 Manual AI mode: ${job.company} is ready in CV Studio. Copy the prompt into any AI chat, then paste the reply back.` });
        loadCandidates();
        return res;
      }
      showBanner({
        text:
          `✅ CV generated for ${job.company}` +
          (res.generated.length ? ` (+ ${res.generated.map((k) => (k === "cover" ? "cover letter" : "outreach note")).join(" + ")})` : "") +
          ` — moved to Drafts & CV Studio` +
          (res.errors.length ? `. ⚠️ ${res.errors.join("; ")}` : "") +
          cvCheckNote(res.validation),
        error: Boolean(res.validation && !res.validation.ok),
        action: { label: "Open in CV Studio", run: () => openEditor(res.folder, res.cvFile) },
      });
      loadCandidates();
      return res;
    } catch (e) {
      setGen((g) => ({ ...g, [job.id]: { status: "error", message: (e as Error).message } }));
      return null;
    }
  }

  // CV Studio sandbox: add the fictional sample job, tailor a CV for it and open the result.
  const [sampleBusy, setSampleBusy] = useState(false);
  async function loadSampleJob() {
    setSampleBusy(true);
    try {
      const added = await api<{ id: string }>("/api/candidates/manual", { method: "POST", json: { ...SAMPLE_JOB, override: true } });
      const fresh = await loadCandidates();
      const job = fresh.jobs.find((j) => j.id === added.id);
      if (!job) throw new Error("The sample job was added but isn't in the list. Refresh and look in Daily Triage.");
      const res = await generate(job);
      if (res && !("manual" in res && res.manual)) openEditor(res.folder, res.cvFile);
      else showBanner({ text: "Sample job added to Daily Triage, but tailoring failed. Check Settings → AI Provider, then click Approve & Generate on it.", error: true });
    } catch (e) {
      showBanner({ text: `Couldn't load the sample job: ${(e as Error).message}`, error: true });
    } finally {
      setSampleBusy(false);
    }
  }

  async function reject(job: Job) {
    setData((d) => (d ? { ...d, jobs: d.jobs.filter((j) => j.id !== job.id) } : d));
    clearTimeout(toastTimer.current);
    setToast({ job });
    toastTimer.current = setTimeout(() => setToast(null), 8000);
    await api("/api/reject", { method: "POST", json: { url: job.url, company: job.company, title: job.title } });
    loadRejected();
  }

  async function undoReject(job: Job) {
    clearTimeout(toastTimer.current);
    setToast(null);
    await restoreRejected(job.url);
  }

  async function restoreRejected(url: string) {
    setRejected((r) => r.filter((x) => urlKey(x.url) !== urlKey(url)));
    await api("/api/reject", { method: "DELETE", json: { url } });
    await Promise.all([loadCandidates(), loadRejected()]);
  }

  async function setStatus(folder: string, status: TrackerStatus | "") {
    const before = folders.find((f) => f.name === folder);
    setFolders((fs) => fs.map((f) => (f.name === folder ? { ...f, status: status || null } : f)));
    await api("/api/tracker", { method: "PUT", json: { folder, status } });
    await Promise.all([loadFolders(), loadCandidates()]); // applied_at / cooldown / tab membership changed

    const company = folder.replace(/_/g, " ");
    if (before?.status === "Draft" && status !== "Draft") {
      showBanner({
        text: `📨 ${company} marked ${status || "Applied"} on ${new Date().toISOString().slice(0, 10)} — still open here, and now tracked in Applied & Cooldown Radar`,
        action: { label: "View in Radar", run: () => setTab("radar") },
      });
    } else if (before?.status !== "Draft" && status === "Draft") {
      const cvFile = before?.cvFiles[0];
      showBanner({
        text: `📝 ${company} moved back to Drafts & CV Studio (cooldown cleared)`,
        action: cvFile ? { label: "Open in CV Studio", run: () => openEditor(folder, cvFile) } : undefined,
      });
    }
  }

  // Interview Review banner "Open →": switch to CV Studio on that company (StudioTab then opens its review view).
  const { openRequest, queueImport, requestOpen } = useReviewJobs();
  // Deep links (desktop recorder redirectUrl): /?tab=studio[&folder=<name>&view=review][&importId=<id>].
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (!q.size) return;
    const importId = q.get("importId");
    const folder = q.get("folder");
    if (q.get("tab") === "studio" || importId) setTab("studio");
    if (importId) queueImport(importId);
    else if (folder && q.get("view") === "review") requestOpen(folder);
    window.history.replaceState(null, "", window.location.pathname); // a reload must not re-import
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!openRequest) return;
    const f = folders.find((x) => x.name === openRequest.folder);
    setTab("studio");
    setSelection((sel) => (sel?.folder === openRequest.folder ? sel : { folder: openRequest.folder, cvFile: f?.cvFiles[0] ?? sel?.cvFile ?? "" }));
  }, [openRequest, folders]);
  // Interview loop "Generate Prep" / "Log Debrief": same jump; StudioTab opens the prep view (and the debrief drawer).
  const loopOpen = useInterviewLoop().openRequest;
  useEffect(() => {
    if (!loopOpen) return;
    const f = folders.find((x) => x.name === loopOpen.folder);
    setTab("studio");
    setSelection((sel) => (sel?.folder === loopOpen.folder ? sel : { folder: loopOpen.folder, cvFile: f?.cvFiles[0] ?? sel?.cvFile ?? "" }));
  }, [loopOpen, folders]);

  const openEditor = useCallback((folder: string, cvFile: string, manual = false) => {
    setSelection({ folder, cvFile, ...(manual ? { manual } : {}) });
    setTab("studio");
    loadFolders();
  }, [loadFolders]);

  // Jobs that already have a CV from an earlier session show as generated.
  const jobs = data?.jobs ?? [];
  const effectiveGen: Record<string, GenState> = { ...gen };
  for (const j of jobs) {
    if (!effectiveGen[j.id] && j.generatedFolder) {
      const f = folders.find((x) => x.name === j.generatedFolder);
      if (f?.cvFiles[0]) effectiveGen[j.id] = { status: "done", folder: f.name, cvFile: f.cvFiles[0] };
    }
  }

  // The funnel: untouched inbox -> Drafts (CV generated, not submitted) -> Applied (any post-submission status).
  const drafts = folders.filter((f) => f.status === "Draft");
  const applied = folders.filter((f) => f.status !== "Draft");
  const tabs: { id: Tab; label: string; icon: typeof Briefcase; count?: number }[] = [
    { id: "triage", label: "Daily Triage", icon: Briefcase, count: jobs.length },
    { id: "studio", label: "CV Studio", icon: FileText, count: drafts.length },
    { id: "radar", label: "Applied Radar", icon: Radar, count: applied.length },
    { id: "settings", label: "Settings", icon: Settings },
  ];
  // New user (no real Master CV yet): highlight Profile & Settings and show the setup banner.
  const noRoles = Boolean(appConfig && !appConfig.onboarding.steps.targetRoles);
  const needsSetup = Boolean(appConfig && !appConfig.onboarding.complete && appConfig.onboarding.masterCv !== "ok");
  const feedbackUrl = appConfig?.feedbackRepoUrl
    ? `${appConfig.feedbackRepoUrl}/issues/new?${new URLSearchParams({
        title: "[Feedback] ",
        body: "**What happened / what would you like?**\n\n\n**Where in the app?** (tab / button)\n\n---\nCV Control Center · " + (typeof navigator !== "undefined" ? navigator.platform : ""),
      })}`
    : null;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-6">
          {/* Left: brand + segmented tab bar */}
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex shrink-0 items-center gap-2">
              <LogoMark />
              <span className="whitespace-nowrap font-semibold text-slate-900">CV Studio</span>
            </div>
            <nav className="flex min-w-0 items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1" aria-label="Sections">
              {tabs.map(({ id, label, icon: Icon, count }) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  aria-current={tab === id ? "page" : undefined}
                  className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    tab === id ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
                  } ${id === "settings" && needsSetup && tab !== id ? "ring-2 ring-indigo-300" : ""}`}
                >
                  <Icon className="size-4" />
                  {label}
                  {count !== undefined && (
                    <span className={`rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${tab === id ? "bg-indigo-50 text-indigo-700" : "bg-slate-200/80 text-slate-600"}`}>
                      {count}
                    </span>
                  )}
                  {id === "settings" && needsSetup && <span className="absolute -right-0.5 -top-0.5 size-2.5 animate-pulse rounded-full bg-indigo-500" />}
                </button>
              ))}
            </nav>
          </div>

          {/* Right: high-frequency global actions only */}
          <div className="flex shrink-0 items-center gap-2">
            <CopyLinkedIn url={appConfig?.linkedinUrl ?? ""} />
            {feedbackUrl && (
              <a
                href={feedbackUrl}
                target="_blank"
                rel="noreferrer"
                title="Report a bug or suggest an idea (opens a GitHub issue)"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                💬 Feedback
              </a>
            )}
          </div>
        </div>
        {banner && (
          <div className="mx-auto max-w-[1600px] px-6 pb-3">
            <div
              className={`flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm ring-1 ${
                banner.error ? "bg-rose-50 text-rose-900 ring-rose-200" : "bg-emerald-50 text-emerald-900 ring-emerald-200"
              }`}
            >
              <span className="flex-1 font-medium">{banner.text}</span>
              {banner.action && (
                <Button
                  variant="primary"
                  onClick={() => {
                    banner.action!.run();
                    setBanner(null);
                  }}
                >
                  {banner.action.label} <ArrowRight className="size-4" />
                </Button>
              )}
              <button onClick={() => setBanner(null)} className="text-emerald-700/60 hover:text-emerald-900" aria-label="Dismiss">
                <X className="size-4" />
              </button>
            </div>
          </div>
        )}
        <InterviewBanner />
      </header>

      <main className="mx-auto max-w-[1600px] px-6 py-5">
        {appConfig && !appConfig.onboarding.complete && !setupDismissed && tab !== "settings" && (
          <div className="mb-5">
            <SetupChecklist
              onboarding={appConfig.onboarding}
              onGo={openSettingsAt}
              onDismiss={() => {
                localStorage.setItem(SETUP_DISMISSED_KEY, "1");
                setSetupDismissed(true);
              }}
            />
          </div>
        )}
        {!data ? (
          <div className="flex items-center justify-center py-20 text-sm text-slate-500">
            <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
          </div>
        ) : tab === "triage" ? (
          <>
          {/* Daily Triage toolbar: scanning is a triage action, not a global one */}
          <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
            <span className="mr-auto text-sm text-slate-500" title={data.generatedAt ?? ""}>
              Last scan: <span className="font-medium text-slate-700">{relativeTime(data.generatedAt ?? null)}</span>
              {data.generatedAt && ` · ${data.totalScanned} scanned · ${data.skippedCount} skipped`}
            </span>
            {scanLog !== null && !scanning && (
              <Button variant="ghost" onClick={() => setScanLog(null)} title="Hide scan log">
                <Terminal className="size-4" /> Hide log
              </Button>
            )}
            {scanning ? (
              <>
                <Button variant="secondary" disabled>
                  <Loader2 className="size-4 animate-spin" /> {stopping ? "Stopping…" : "Scanning…"}
                </Button>
                <Button variant="danger" onClick={stopScan} disabled={stopping} title="Stop the scan and keep the matches found so far">
                  Stop Scan ⏹
                </Button>
              </>
            ) : noRoles ? (
              <Button variant="primary" onClick={() => openSettingsAt("settings-profile:target-roles")} title="Scans match job titles against your target roles">
                Set Target Roles to Start Scanning <ArrowRight className="size-4" />
              </Button>
            ) : (
              <Button variant="primary" onClick={runScan}>
                <RefreshCw className="size-4" /> Run New Scan
              </Button>
            )}
          </div>
          {appConfig && (
            <p className="-mt-2 mb-4 text-xs text-slate-500">
              Sources: {appConfig.onboarding.atsBoards} ATS boards ·{" "}
              {appConfig.onboarding.email.connected ? (
                <>Gmail Inbox Sync: connected</>
              ) : (
                <>
                  Gmail Inbox Sync (Optional): Not Connected —{" "}
                  <button onClick={() => openSettingsAt("settings-sources:gmail")} className="font-medium text-sky-700 hover:underline">
                    Connect Gmail
                  </button>
                </>
              )}
            </p>
          )}
          {scanLog !== null && (
            <pre ref={logRef} className="mb-4 max-h-48 overflow-y-auto rounded-lg bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-200">
              {scanLog || "Starting fetch_jobs.py…"}
            </pre>
          )}
          <TriageTab
            jobs={jobs}
            gen={effectiveGen}
            onGenerate={generate}
            onReject={reject}
            onOpenEditor={openEditor}
            onAdded={async (id, thenGenerate) => {
              const fresh = await loadCandidates();
              const job = fresh.jobs.find((j) => j.id === id);
              if (thenGenerate && job) generate(job); // "Add & Generate CV ✨": same flow as Approve & Generate
            }}
            rejected={rejected}
            onRestore={restoreRejected}
            extras={extras}
            onExtrasChange={setExtras}
            hasScanned={Boolean(data.generatedAt)}
            scanning={scanning}
            onRunScan={runScan}
            onboarding={appConfig?.onboarding ?? null}
            onSetup={() => openSettingsAt(appConfig?.onboarding.steps.masterCv ? "settings-profile:target-roles" : "settings-profile:master-cv")}
            onSandbox={loadSampleJob}
            sampleBusy={sampleBusy}
          />
          </>
        ) : tab === "studio" ? (
          <StudioTab folders={folders} selection={selection} onSelect={setSelection} onStatusChange={setStatus} onFoldersChanged={loadFolders} onLoadSample={loadSampleJob} sampleBusy={sampleBusy} />
        ) : tab === "settings" ? (
          <SettingsTab
            onChanged={() => {
              loadConfig();
              loadFolders();
              loadCandidates();
            }}
          />
        ) : (
          <RadarTab
            folders={applied}
            onStatusChange={setStatus}
            onOpenEditor={openEditor}
            onFoldersChanged={loadFolders}
            onSynced={(text, ok) => {
              showBanner({ text, error: !ok });
              loadFolders();
            }}
          />
        )}
      </main>

      <footer className="mx-auto flex max-w-[1600px] items-center justify-end gap-3 px-6 pb-6 text-xs text-slate-400">
        <span>Feedback &amp; Ideas:</span>
        <a href={`${appConfig?.feedbackRepoUrl || PROJECT_REPO}/issues`} target="_blank" rel="noreferrer" className="hover:text-slate-700 hover:underline">
          GitHub Issues
        </a>
        <span aria-hidden>·</span>
        <a href={FEEDBACK_MAIL} className="hover:text-slate-700 hover:underline">
          Email
        </a>
      </footer>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
          <span>
            Rejected <span className="font-medium">{toast.job.company}</span> — {toast.job.title}
          </span>
          <button onClick={() => undoReject(toast.job)} className="flex items-center gap-1 font-medium text-sky-300 hover:text-sky-200">
            <Undo2 className="size-4" /> Undo
          </button>
          <button onClick={() => setToast(null)} className="text-slate-400 hover:text-white" aria-label="Dismiss">
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Header button: copies the LinkedIn URL (Settings → Identity) for external application forms. */
function CopyLinkedIn({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    // The tooltip opens on hover and on keyboard focus (group-focus-within); a disabled button still shows it via the wrapper.
    <span className="group relative inline-flex">
    <button
      onClick={() =>
        navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        })
      }
      disabled={!url}
      aria-describedby="copy-linkedin-tip"
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
        copied ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      {copied ? (
        <>
          <Check className="size-3.5" /> Copied! ✓
        </>
      ) : (
        <>
          <span className="flex size-4 items-center justify-center rounded-[3px] bg-[#0a66c2] text-[9px] font-bold leading-none text-white">in</span>
          Copy LinkedIn
        </>
      )}
    </button>
    <span
      id="copy-linkedin-tip"
      role="tooltip"
      className="pointer-events-none invisible absolute right-0 top-full z-50 mt-2 w-72 rounded-lg bg-slate-900 px-3 py-2.5 text-left text-xs leading-relaxed text-slate-100 opacity-0 shadow-lg transition group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
    >
      Because every job application form asks for your LinkedIn URL — and opening LinkedIn, going to your profile, and copying the link every single time gets old fast.
      <span className="mt-1.5 block truncate font-mono text-[11px] text-slate-400">{copied ? "Copied! ✓" : url || "Add your LinkedIn URL in Settings first."}</span>
    </span>
    </span>
  );
}
