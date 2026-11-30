"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronUp, Download, ExternalLink, FileText, FolderOpen, Loader2, RefreshCw, Save } from "lucide-react";
import { SPACE_NAMED_CV_RE, TRACKER_STATUSES, cvRoleLabel, type CompanyFolder, type TrackerStatus } from "@/lib/types";
import { Badge, Button, LinkButton, api, relativeTime } from "./ui";
import { DocPanel, ExtrasCheckboxes, NO_EXTRAS, type ExtraOptions } from "./DocPanel";

export type Selection = { folder: string; cvFile: string } | null;

const cvLabel = cvRoleLabel;

export function StudioTab({ folders, selection, onSelect, onStatusChange, onFoldersChanged }: {
  folders: CompanyFolder[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  onStatusChange: (folder: string, status: TrackerStatus | "") => Promise<unknown>;
  onFoldersChanged: () => unknown;
}) {
  const generated = folders.filter((f) => f.hasMd);
  // Tab 2 is the Drafts stage of the funnel; submitted applications' CVs stay reachable in a collapsed group.
  const draftCvs = generated.filter((f) => f.status === "Draft");
  const appliedCvs = generated.filter((f) => f.status !== "Draft");
  const [showApplied, setShowApplied] = useState(false);
  const current = folders.find((f) => f.name === selection?.folder) ?? null;
  const isDraft = current?.status === "Draft";
  // "Did you submit?" prompt: shown after Download PDF / Open Job Posting while the folder is still a Draft.
  const [askFor, setAskFor] = useState<string | null>(null);
  const promptAfter = () => {
    if (isDraft && current) setAskFor(current.name);
  };
  const markApplied = async () => {
    if (!current) return;
    setAskFor(null);
    const next = draftCvs.find((f) => f.name !== current.name);
    await onStatusChange(current.name, "Applied"); // moves it to Applied & Cooldown Radar (the page shows a banner)
    if (next) onSelect({ folder: next.name, cvFile: next.cvFiles[0] });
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
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const loadedKeyRef = useRef<string | null>(null); // which CV the editor currently shows

  // "Edit JD" drawer for the selected folder's job_description.txt.
  type JdState = { folder: string; text: string; saved: string; source: string | null; notice: string | null };
  const [jd, setJd] = useState<JdState | null>(null);
  const [jdBusy, setJdBusy] = useState<"load" | "save" | null>(null);
  const jdOpen = jd !== null && jd.folder === selection?.folder;

  // Default to the newest Draft (or, with no drafts, the newest CV).
  useEffect(() => {
    const first = draftCvs[0] ?? generated[0];
    if (!selection && first) onSelect({ folder: first.name, cvFile: first.cvFiles[0] });
  }, [selection, draftCvs, generated, onSelect]);

  const load = useCallback(async (s: NonNullable<Selection>) => {
    loadedKeyRef.current = `${s.folder}/${s.cvFile}`;
    setBusy("load");
    setMessage(null);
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
        body: JSON.stringify({ folder: target.folder, cvFile: target.cvFile, ...extras }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 422 && data.needsJd) {
        setRegen(null);
        await openJd(`No job description is saved for ${target.folder.replace(/_/g, " ")} yet. Paste it here, then Save & Regenerate CV.`);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
      setRegen(null);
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
        setMessage({
          tone: errors ? "error" : "ok",
          text: (next.cvFile !== target.cvFile
            ? `Regenerated as "${next.cvFile}"${pages}. The original ${target.cvFile} is unchanged.`
            : `Regenerated with the updated Master CV${pages}.`) + docs + errors,
        });
      }
    } catch (e) {
      setRegen(null);
      setMessage({ tone: "error", text: `Regenerate failed: ${(e as Error).message}` });
    }
  }

  if (!generated.length) {
    return (
      <div className="rounded-xl bg-white p-10 text-center text-sm text-slate-500 ring-1 ring-slate-200">
        No generated CVs yet. Approve a role in Daily Triage to create one.
      </div>
    );
  }

  const dirty = markdown !== saved;
  const pdfUrl = selection
    ? `/api/pdf?folder=${encodeURIComponent(selection.folder)}&file=${encodeURIComponent(selection.cvFile)}&v=${pdfVersion}`
    : "";

  const company = current?.name.replace(/_/g, " ") ?? "";
  const appliedSelected = Boolean(current && current.status !== "Draft");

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

  return (
    <div className="flex h-[calc(100vh-9.5rem)] flex-col gap-3">
      {current && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-2.5 ring-1 ring-slate-200">
            <h2 className="font-semibold text-slate-900">{company}</h2>
            {isDraft ? (
              <Badge tone="sky">📝 Draft · not applied, no cooldown</Badge>
            ) : current.appliedAt ? (
              <Badge tone="emerald">Applied {current.appliedAt} · cooldown running</Badge>
            ) : null}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button variant="ghost" onClick={() => api("/api/open", { method: "POST", json: { folder: current.name } })} title="Open the company folder in Finder">
                <FolderOpen className="size-4" />
              </Button>
              {current.jobUrl && (
                <LinkButton href={current.jobUrl} target="_blank" rel="noreferrer" onClick={promptAfter}>
                  <ExternalLink className="size-4" /> Open Job Posting
                </LinkButton>
              )}
              {hasPdf && (
                <LinkButton href={downloadUrl} onClick={promptAfter}>
                  <Download className="size-4" /> Download PDF
                </LinkButton>
              )}
              <Button onClick={() => (jdOpen ? setJd(null) : openJd())} disabled={jdBusy === "load"} title="View or edit this company's job_description.txt">
                {jdBusy === "load" ? <Loader2 className="size-4 animate-spin" /> : jdOpen ? <ChevronUp className="size-4" /> : <FileText className="size-4" />}
                Edit JD 📄
              </Button>
              <ExtrasCheckboxes compact value={extras} onChange={setExtras} />
              <Button onClick={() => regenerate()} disabled={regen !== null || busy !== null} title="Re-run the AI tailoring with the current Master_CV.md, CLAUDE.md and style.css">
                {regenerating ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                {regenerating ? "Regenerating with updated Master CV..." : "Regenerate CV 🔄"}
              </Button>
              {isDraft && (
                <Button variant="primary" onClick={markApplied}>
                  <CheckCircle2 className="size-4" /> Mark as Applied ✅
                </Button>
              )}
              <select
                value={current.status ?? ""}
                onChange={(e) => {
                  setAskFor(null);
                  onStatusChange(current.name, e.target.value as TrackerStatus | "");
                }}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-sky-400"
                aria-label="Application status"
              >
                {current.status === null && <option value="">Applied (legacy)</option>}
                {TRACKER_STATUSES.map((st) => (
                  <option key={st}>{st}</option>
                ))}
              </select>
            </div>
          </div>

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

    <div className="grid min-h-0 flex-1 grid-cols-[15rem_1fr_1fr] gap-4">
      <aside className="overflow-y-auto rounded-xl bg-white p-2 ring-1 ring-slate-200">
        <p className="px-2 pb-2 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-400">📝 Drafts · awaiting submission ({draftCvs.length})</p>
        {draftCvs.length === 0 && <p className="px-3 pb-2 text-xs text-slate-500">No drafts. Approve a role in Daily Triage to create one.</p>}
        {draftCvs.flatMap((f) => f.cvFiles.map((cvFile) => cvItem(f, cvFile)))}

        {appliedCvs.length > 0 && (
          <>
            <button
              onClick={() => setShowApplied((v) => !v)}
              className="mt-3 flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-400 hover:bg-slate-50"
            >
              Submitted applications ({appliedCvs.length})
              <ChevronUp className={`size-3.5 transition ${showApplied || appliedSelected ? "" : "rotate-180"}`} />
            </button>
            {(showApplied || appliedSelected) && appliedCvs.flatMap((f) => f.cvFiles.map((cvFile) => cvItem(f, cvFile)))}
          </>
        )}
      </aside>

      <section className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
        {selection && (
          <>
            <DocPanel key={`note-${selection.folder}`} kind="note" folder={selection.folder} cvFile={selection.cvFile} version={docVersion} />
            <DocPanel key={`cover-${selection.folder}`} kind="cover" folder={selection.folder} cvFile={selection.cvFile} version={docVersion} />
          </>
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
    </div>
  );
}
