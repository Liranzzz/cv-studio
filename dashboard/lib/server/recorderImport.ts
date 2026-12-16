import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFolderForCompany, listCompanyFolders, safeFolder } from "./folders";

/**
 * Hand-off from the standalone desktop recorder: it POSTs the finished recording to /api/interview-review/import, the
 * audio waits here (os.tmpdir()/cv-studio-imports/<importId>.<ext> + <importId>.json), and the Interview Review tab
 * pulls it once with GET ?id= (which deletes it) and transcribes it like a dropped file. Anything older than an hour
 * is removed on every call.
 */
export const IMPORT_DIR = path.join(os.tmpdir(), "cv-studio-imports");
const MAX_AGE_MS = 60 * 60 * 1000;
const ID_RE = /^[0-9a-f-]{36}$/;
export type StereoChannels = "left-interviewer" | "right-interviewer";
export type ImportMeta = { id: string; fileName: string; ext: string; mime: string; company: string; folder: string | null; stereoChannels: StereoChannels | null; createdAt: string };

const MIME: Record<string, string> = { wav: "audio/wav", m4a: "audio/mp4", mp3: "audio/mpeg", webm: "audio/webm" };
export const IMPORT_EXT = /\.(wav|m4a|mp3|webm)$/i;

export function cleanupImports() {
  try {
    for (const f of fs.readdirSync(IMPORT_DIR)) {
      const file = path.join(IMPORT_DIR, f);
      if (Date.now() - fs.statSync(file).mtimeMs > MAX_AGE_MS) fs.rmSync(file, { force: true });
    }
  } catch {
    /* no directory yet */
  }
}

/** The company folder for an import: jobId if it names a folder, else the best match for the company name. */
export function resolveFolder(company: string, jobId: string): string | null {
  if (jobId) {
    try {
      safeFolder(jobId);
      return jobId;
    } catch {
      /* not a folder name */
    }
  }
  return company.trim() ? (findFolderForCompany(company.trim(), listCompanyFolders())?.name ?? null) : null;
}

export async function saveImport(file: File, opts: { company: string; jobId: string; stereoChannels: StereoChannels | null }): Promise<ImportMeta> {
  cleanupImports();
  fs.mkdirSync(IMPORT_DIR, { recursive: true, mode: 0o700 });
  const ext = (file.name.match(IMPORT_EXT)?.[1] ?? "wav").toLowerCase();
  const folder = resolveFolder(opts.company, opts.jobId);
  const meta: ImportMeta = {
    id: crypto.randomUUID(),
    fileName: path.basename(file.name).slice(0, 120) || `interview.${ext}`,
    ext,
    mime: MIME[ext],
    company: opts.company.trim().slice(0, 120) || (folder ? folder.replace(/_/g, " ") : ""),
    folder,
    stereoChannels: opts.stereoChannels,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(IMPORT_DIR, `${meta.id}.${ext}`), Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
  fs.writeFileSync(path.join(IMPORT_DIR, `${meta.id}.json`), JSON.stringify(meta), { mode: 0o600 });
  return meta;
}

/** Read an import once: returns the audio + metadata and deletes both files. null when missing or expired. */
export function takeImport(id: string): { meta: ImportMeta; audio: Buffer } | null {
  cleanupImports();
  if (!ID_RE.test(id)) return null;
  const metaFile = path.join(IMPORT_DIR, `${id}.json`);
  if (!fs.existsSync(metaFile)) return null;
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as ImportMeta;
  const audioFile = path.join(IMPORT_DIR, `${id}.${meta.ext}`);
  const audio = fs.existsSync(audioFile) ? fs.readFileSync(audioFile) : null;
  fs.rmSync(audioFile, { force: true });
  fs.rmSync(metaFile, { force: true });
  return audio ? { meta, audio } : null;
}
