import fs from "node:fs";
import path from "node:path";
import { CV_FILE_RE, pinCooldownClock, safeFileInFolder } from "@/lib/server/folders";
import { findJobForFolder } from "@/lib/server/jobText";
import { renderPdf } from "@/lib/server/pdf";
import { cvFileName, finishManualCv, manualTailorPrompt } from "@/lib/server/tailor";
import { track } from "@/lib/server/telemetry";
import { readUserConfig } from "@/lib/server/userConfig";
import { toLang } from "@/lib/languages";
import { SPACE_NAMED_CV_RE, cvRoleLabel } from "@/lib/types";

/**
 * Manual (copy-paste) AI mode for one CV in CV Studio. No AI calls happen here.
 * GET  ?folder&cvFile[&lang]  -> {prompt}: the full schema-locked tailoring prompt (Master_CV.md + CLAUDE.md + the folder's JD)
 * POST {folder, cvFile, text} -> saves the pasted reply as the CV, renders the PDF, returns {cvFile, pages, validation}
 */
function target(folder: unknown, cvFile: unknown) {
  if (typeof cvFile !== "string" || !CV_FILE_RE.test(cvFile)) throw new Error("Not a CV file");
  const filePath = safeFileInFolder(String(folder ?? ""), cvFile);
  const job = findJobForFolder(String(folder));
  if (!job?.jobText) throw new Error("No job description on file for this folder. Add it with Edit JD first.");
  const title = job.title ?? (cvRoleLabel(cvFile).replace(/\bPM\b/, "Product Manager") || "Product Manager");
  return { filePath, job: { company: job.company, title, jobText: job.jobText } };
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const { job } = target(q.get("folder"), q.get("cvFile"));
    return Response.json({ prompt: manualTailorPrompt({ ...job, lang: toLang(q.get("lang"), readUserConfig().cv_language) }) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const { folder, cvFile, text, lang } = await req.json().catch(() => ({}));
  try {
    if (typeof text !== "string" || !text.trim()) throw new Error("Paste the AI's reply first.");
    const { filePath, job } = target(folder, cvFile);
    const { cvMarkdown, validation } = finishManualCv(text, toLang(lang, readUserConfig().cv_language));
    // Same naming rule as Regenerate: space-named CVs are replaced in place, older names are left untouched.
    const outFile = SPACE_NAMED_CV_RE.test(cvFile) ? cvFile : cvFileName(job.title);
    const mdPath = path.join(path.dirname(filePath), outFile);
    pinCooldownClock(folder);
    fs.writeFileSync(mdPath, cvMarkdown);
    const { pages } = await renderPdf(mdPath);
    track("cv_generated", { regenerate: false, manual: true, has_cover_letter: false, has_outreach_note: false, lang: toLang(lang, readUserConfig().cv_language) });
    return Response.json({ ok: true, cvFile: outFile, pages, validation });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
