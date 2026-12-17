import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CV_DIR, findFolderForCompany, listCompanyFolders, safeFolder } from "./folders";
import { keepRecording, relToHome } from "./recordings";

/**
 * Hand-off from the standalone desktop recorder: it POSTs the finished recording to /api/interview-review/import. The
 * audio is kept permanently (<CV_HOME>/<folder>/recordings/, or <CV_HOME>/recordings/ when no job matches; see
 * recordings.ts), only a small ticket waits in os.tmpdir()/cv-studio-imports/<importId>.json, and the Interview Review
 * tab pulls the audio once with GET ?id= (which removes the ticket, never the audio) and transcribes it like a dropped file.
 */
export const IMPORT_DIR = path.join(os.tmpdir(), "cv-studio-imports");
const ID_RE = /^[0-9a-f-]{36}$/;
export type StereoChannels = "left-interviewer" | "right-interviewer";
/** recording: the kept audio file, relative to CV_HOME. */
export type ImportMeta = { id: string; fileName: string; ext: string; mime: string; company: string; folder: string | null; stereoChannels: StereoChannels | null; createdAt: string; recording: string };

const MIME: Record<string, string> = { wav: "audio/wav", m4a: "audio/mp4", mp3: "audio/mpeg", webm: "audio/webm" };
export const IMPORT_EXT = /\.(wav|m4a|mp3|webm)$/i;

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
  fs.mkdirSync(IMPORT_DIR, { recursive: true, mode: 0o700 });
  const ext = (file.name.match(IMPORT_EXT)?.[1] ?? "wav").toLowerCase();
  const folder = resolveFolder(opts.company, opts.jobId);
  const kept = await keepRecording(file, folder);
  const meta: ImportMeta = {
    id: crypto.randomUUID(),
    fileName: path.basename(kept),
    ext,
    mime: MIME[ext],
    company: opts.company.trim().slice(0, 120) || (folder ? folder.replace(/_/g, " ") : ""),
    folder,
    stereoChannels: opts.stereoChannels,
    createdAt: new Date().toISOString(),
    recording: relToHome(kept),
  };
  fs.writeFileSync(path.join(IMPORT_DIR, `${meta.id}.json`), JSON.stringify(meta), { mode: 0o600 });
  return meta;
}

/** Read an import once: returns the audio + metadata and removes the ticket (the audio file stays). null when missing. */
export function takeImport(id: string): { meta: ImportMeta; audio: Buffer } | null {
  if (!ID_RE.test(id)) return null;
  const metaFile = path.join(IMPORT_DIR, `${id}.json`);
  if (!fs.existsSync(metaFile)) return null;
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as ImportMeta;
  const audioFile = path.resolve(CV_DIR, meta.recording ?? "");
  if (!meta.recording || !audioFile.startsWith(CV_DIR + path.sep) || !fs.existsSync(audioFile)) return null;
  fs.rmSync(metaFile, { force: true });
  return { meta, audio: fs.readFileSync(audioFile) };
}
