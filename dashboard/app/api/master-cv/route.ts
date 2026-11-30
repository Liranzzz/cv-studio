import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CV_DIR } from "@/lib/server/folders";
import { llmText } from "@/lib/server/llm";
import { MASTER_CV_EXAMPLE_PATH, MASTER_CV_PATH, masterCvState } from "@/lib/server/settings";

const run = promisify(execFile);
const ENV = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };

/** The current Master_CV.md (or the starter template when there is none yet). */
export async function GET() {
  const exists = fs.existsSync(MASTER_CV_PATH);
  const text = exists ? fs.readFileSync(MASTER_CV_PATH, "utf8") : fs.existsSync(MASTER_CV_EXAMPLE_PATH) ? fs.readFileSync(MASTER_CV_EXAMPLE_PATH, "utf8") : "";
  return Response.json({ text, exists, state: masterCvState() });
}

/** "Save Master CV": keeps a dated backup of the previous version first (_Master_CV_backup_YYYY-MM-DD.md). */
export async function PUT(req: Request) {
  const { text } = await req.json().catch(() => ({}));
  if (typeof text !== "string" || text.trim().length < 100) return Response.json({ error: "The master CV looks empty." }, { status: 400 });
  if (fs.existsSync(MASTER_CV_PATH)) {
    const backup = path.join(CV_DIR, `_Master_CV_backup_${new Date().toISOString().slice(0, 10)}.md`);
    if (!fs.existsSync(backup)) fs.copyFileSync(MASTER_CV_PATH, backup);
  }
  fs.writeFileSync(MASTER_CV_PATH, text.endsWith("\n") ? text : text + "\n");
  return Response.json({ ok: true, state: masterCvState() });
}

/** Extract plain text from an uploaded CV, locally: pdftotext for PDF, pandoc for DOCX, as-is for TXT/MD. */
async function extractText(file: File): Promise<string> {
  const ext = path.extname(file.name).toLowerCase();
  if (ext === ".txt" || ext === ".md") return await file.text();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cv-import-"));
  const src = path.join(tmp, `upload${ext}`);
  try {
    fs.writeFileSync(src, Buffer.from(await file.arrayBuffer()));
    if (ext === ".pdf") return (await run("pdftotext", ["-layout", src, "-"], { env: ENV, maxBuffer: 20e6 })).stdout;
    if (ext === ".docx") return (await run("pandoc", [src, "-t", "plain", "--wrap=none"], { env: ENV, maxBuffer: 20e6 })).stdout;
    throw new Error("Upload a .pdf, .docx, .txt or .md file.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Upload an existing CV -> a draft Master_CV.md (NOT saved: it opens in the editor for review, then "Save Master CV"). */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file uploaded.");
    if (file.size > 10e6) throw new Error("File too large (max 10 MB).");
    const raw = (await extractText(file)).trim();
    if (raw.length < 200) throw new Error("Couldn't read enough text from that file (is it a scanned image?).");
    const template = fs.existsSync(MASTER_CV_EXAMPLE_PATH) ? fs.readFileSync(MASTER_CV_EXAMPLE_PATH, "utf8") : "";
    const draft = await llmText({
      prompt: `Convert this CV into a Markdown "master CV" knowledge bank that follows the structure of the template below.

Rules:
- Use ONLY facts present in the CV text: never invent roles, dates, metrics, employers, tools or achievements.
- Keep every role, every achievement and every number. Split dense paragraphs into one-achievement-per-bullet lines; keep the original numbers and qualifiers exactly.
- Roles in reverse-chronological order, each as "### Company | Title | YYYY-YYYY".
- Write two Professional Summary options (A and B) using only facts from the CV; group skills into the template's competency blocks where the CV supports them (omit blocks it doesn't support).
- Keep the template's HTML TAILORING comment. Plain ASCII where possible. Output only the Markdown, no preamble and no code fences.

<template>
${template}
</template>

<cv_text>
${raw.slice(0, 60000)}
</cv_text>`,
      maxTokens: 32000,
      effort: "high",
    });
    return Response.json({ draft: draft.replace(/^```\w*\n?|```\s*$/g, "").trim() + "\n", chars: raw.length });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 422 });
  }
}
