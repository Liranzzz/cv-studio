import fs from "node:fs";
import path from "node:path";
import { CV_FILE_RE, pinCooldownClock, safeFileInFolder } from "@/lib/server/folders";
import { aiMode, aiSettings } from "@/lib/server/llm";
import { generateExtras } from "@/lib/server/docs";
import { findJobForFolder, saveJobDescription } from "@/lib/server/jobText";
import { renderPdf } from "@/lib/server/pdf";
import { track } from "@/lib/server/telemetry";
import { cvFileName, tailorCv } from "@/lib/server/tailor";
import { readUserConfig } from "@/lib/server/userConfig";
import { toLang } from "@/lib/languages";
import { SPACE_NAMED_CV_RE, cvRoleLabel } from "@/lib/types";

const running = new Set<string>(); // one regeneration per folder at a time

/** "Liran_Zehavi_CV_-_Senior_AI_PM.md" -> "Senior AI Product Manager" (title fallback when the JD has none). */
function titleFromCvFile(file: string) {
  const label = cvRoleLabel(file).replace(/[_-]+/g, " ").trim();
  return label.replace(/\bPM\b/, "Product Manager") || "Product Manager";
}

/**
 * Regenerate a folder's tailored CV with the current Master_CV.md, CLAUDE.md and style.css.
 * Body: {folder, cvFile, jdText?, coverLetter?, outreachNote?, lang?} (lang: CV Studio's per-job choice, else Settings' cv_language) (the two extras are off unless true). Returns 422 {needsJd: true} when no JD is on file, so the UI can ask for one.
 *
 * Output file: a space-named CV ("<Name> CV <Role>.md") is overwritten in place. An older-named one
 * ("Liran_Zehavi_CV_-_PM.md", "Liran Zehavi CV - PM.md"…) is left untouched on disk, and the new CV is written under
 * the space-separated name. Returns the file actually written as `cvFile`.
 * Tracker status and applied_at are never changed.
 */
export async function POST(req: Request) {
  const { folder, cvFile, jdText, coverLetter, outreachNote, lang: rawLang } = await req.json().catch(() => ({}));
  const lang = toLang(rawLang, readUserConfig().cv_language);
  let sourcePath: string;
  try {
    if (typeof cvFile !== "string" || !CV_FILE_RE.test(cvFile)) throw new Error("Not a CV file");
    sourcePath = safeFileInFolder(String(folder ?? ""), cvFile);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  if (running.has(folder)) return Response.json({ error: "Already regenerating this CV." }, { status: 409 });

  const pasted = typeof jdText === "string" && jdText.trim().length >= 100 ? jdText.trim() : null;
  const found = findJobForFolder(folder);
  const company = found?.company ?? folder.replace(/_/g, " ");
  const title = found?.title ?? titleFromCvFile(cvFile);
  const jobText = pasted ?? found?.jobText;
  if (!jobText) {
    return Response.json(
      { needsJd: true, error: "No job description on file for this folder. Add it in Edit JD to regenerate from it." },
      { status: 422 },
    );
  }

  const dir = path.dirname(sourcePath);
  const outFile = SPACE_NAMED_CV_RE.test(cvFile) ? cvFile : cvFileName(title);
  const mdPath = path.join(dir, outFile);

  // Manual (copy-paste) mode: nothing is overwritten here; CV Studio shows the copy-prompt / paste-reply panel.
  if (aiMode() === "manual") {
    if (pasted) saveJobDescription(dir, { company, title, jobText });
    return Response.json({ ok: true, manual: true, cvFile });
  }

  running.add(folder);
  try {
    const prev = pinCooldownClock(folder);

    const { cvMarkdown, validation } = await tailorCv({ company, title, jobText, lang });

    fs.writeFileSync(mdPath, cvMarkdown);
    if (pasted || found?.source === "candidates") saveJobDescription(dir, { company, title, url: prev?.job_url ?? undefined, jobText });
    const { pages } = await renderPdf(mdPath);

    const extras = await generateExtras(folder, outFile, { coverLetter, outreachNote }, lang);
    track("cv_generated", { regenerate: true, has_cover_letter: extras.generated.includes("cover"), has_outreach_note: extras.generated.includes("note"), lang, provider: aiSettings().provider });
    return Response.json({ ok: true, cvFile: outFile, pages, jdSource: pasted ? "pasted" : found!.source, validation, ...extras });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  } finally {
    running.delete(folder);
  }
}
