import fs from "node:fs";
import path from "node:path";
import { CV_DIR, safeFolder } from "./folders";

/**
 * Original interview audio is kept permanently: <CV_HOME>/<folder>/recordings/, or <CV_HOME>/recordings/ (the inbox)
 * while no job is attached. Nothing in the dashboard deletes these files; .gitignore keeps them out of git.
 */
export const INBOX_DIR = path.join(CV_DIR, "recordings");

export const recordingsDir = (folder: string | null) => (folder ? path.join(safeFolder(folder), "recordings") : INBOX_DIR);

const pad = (n: number) => String(n).padStart(2, "0");
/** Local time as YYYYMMDD-HHMMSS, the recorder's file naming. */
export const stamp = (d = new Date()) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

const sizeOf = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.size;

/** A plain file name (no folders, no leading dots), falling back to interview-<stamp>.<ext>. */
function cleanName(name: string, ext: string) {
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\0:]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return base || `interview-${stamp()}.${ext}`;
}

/** First free "<name>", "<name> (2)", … in dir. */
function freePath(dir: string, name: string) {
  const { name: stem, ext } = path.parse(name);
  for (let i = 1; ; i++) {
    const p = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
    if (!fs.existsSync(p)) return p;
  }
}

/**
 * Store an uploaded recording permanently and return its path. The same file (same name and size) already in place,
 * e.g. written there by the desktop recorder or dragged back in from recordings/, is reused, and the same file waiting
 * in the inbox is moved into the job's folder, so nothing is duplicated.
 */
export async function keepRecording(file: File, folder: string | null): Promise<string> {
  const dir = recordingsDir(folder);
  fs.mkdirSync(dir, { recursive: true });
  const name = cleanName(file.name, file.name.split(".").pop()?.toLowerCase() || "wav");
  const target = path.join(dir, name);
  if (sizeOf(target) === file.size) return target;
  const inbox = path.join(INBOX_DIR, name);
  if (folder && !fs.existsSync(target) && sizeOf(inbox) === file.size) {
    fs.renameSync(inbox, target);
    return target;
  }
  const out = freePath(dir, name);
  fs.writeFileSync(out, Buffer.from(await file.arrayBuffer()), { flag: "wx" });
  return out;
}

/** Move a recording from the inbox (<CV_HOME>/recordings/) into <folder>/recordings/ once it's attached to a job. */
export function assignRecording(name: unknown, folder: string): string {
  if (typeof name !== "string" || !name || name !== path.basename(name) || name.startsWith(".")) throw new Error("Invalid recording name");
  const src = path.join(INBOX_DIR, name);
  const size = sizeOf(src);
  if (size === undefined) throw new Error(`Recording not found in recordings/: ${name}`);
  const dir = recordingsDir(folder);
  fs.mkdirSync(dir, { recursive: true });
  const same = path.join(dir, name);
  if (sizeOf(same) === size) return same; // already there (copied earlier): keep the inbox copy too, never delete audio
  const dst = freePath(dir, name);
  fs.renameSync(src, dst);
  return dst;
}

/** Path relative to CV_HOME, for messages and the UI. */
export const relToHome = (p: string) => path.relative(CV_DIR, p);
