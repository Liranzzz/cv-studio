import fs from "node:fs";
import path from "node:path";
import { CANDIDATES_PATH, findFolderForCompany, listCompanyFolders, safeFolder } from "./folders";

export const JD_FILE = "job_description.txt";
const JD_FILES = [JD_FILE, "jd.txt"];

export type FolderJob = { company: string; title: string | null; jobText: string; source: "folder" | "candidates" };

/** Save the JD next to the CV so the folder can be regenerated later without candidates.json. */
export function saveJobDescription(dir: string, job: { company: string; title: string; url?: string; jobText: string }) {
  const header = [`Company: ${job.company}`, job.title ? `Role: ${job.title}` : "", job.url && /^https?:/.test(job.url) ? `URL: ${job.url}` : ""].filter(Boolean).join("\n");
  fs.writeFileSync(path.join(dir, JD_FILE), `${header}\n---\n${job.jobText.trim()}\n`);
}

/**
 * The job description for a company folder: job_description.txt / jd.txt inside the folder first,
 * then the matching job in candidates.json. null when neither exists (older folders).
 */
export function findJobForFolder(folder: string): FolderJob | null {
  const dir = safeFolder(folder);
  const fallbackCompany = folder.replace(/_/g, " ");

  for (const name of JD_FILES) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    // Files written by saveJobDescription() start with "Company: / Role: / URL:" lines and a "---" separator.
    const [head, body] = text.includes("\n---\n") ? text.split(/\n---\n([\s\S]*)/) : ["", text];
    if (!body?.trim()) continue;
    return {
      company: head.match(/^Company:\s*(.+)$/m)?.[1]?.trim() || fallbackCompany,
      title: head.match(/^Role:\s*(.+)$/m)?.[1]?.trim() || null,
      jobText: body.trim(),
      source: "folder",
    };
  }

  try {
    const folders = listCompanyFolders();
    const candidates: { company?: string; title?: string; raw_text?: string }[] = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8")).candidates ?? [];
    const hit = candidates.find((c) => c.company && c.raw_text && findFolderForCompany(c.company, folders)?.name === folder);
    if (hit) {
      return { company: hit.company!.trim(), title: hit.title?.replace(/\s+[@|].*$/, "").trim() || null, jobText: hit.raw_text!, source: "candidates" };
    }
  } catch {
    /* no candidates.json */
  }
  return null;
}
