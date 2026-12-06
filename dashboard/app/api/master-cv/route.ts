import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CV_DIR } from "@/lib/server/folders";
import { numbersIn } from "@/lib/server/cvValidate";
import { aiMode, llmText } from "@/lib/server/llm";
import { pythonBin } from "@/lib/server/python";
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

const PDF_UNREADABLE =
  "Could not read PDF automatically (missing poppler/pdftotext). Install via 'brew install poppler' or upload a .docx / .txt file instead.";

/** pypdf fallback (installed into ~/CV/.venv by setup.sh); the file path is passed as an argument, never interpolated. */
const PYPDF_SCRIPT = `import sys
from pypdf import PdfReader
reader = PdfReader(sys.argv[1])
pages = []
for i, page in enumerate(reader.pages):  # every page, in order: nothing on page 2+ may be lost
    pages.append(page.extract_text() or "")
sys.stdout.write("\\n\\n".join(pages))`;

/**
 * PDF -> text, ALL pages: poppler's pdftotext (Homebrew paths first, since the dev server's PATH often lacks them, then PATH),
 * else Python pypdf. A missing binary, or one that fails on this file, moves on to the next option.
 */
async function pdfText(src: string): Promise<string> {
  const candidates = [...["/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"].filter((p) => fs.existsSync(p)), "pdftotext"];
  for (const bin of candidates) {
    try {
      // No -f/-l: pdftotext reads every page. Pages are separated by form feeds; turn them into blank lines.
      return (await run(bin, ["-layout", "-enc", "UTF-8", src, "-"], { env: ENV, maxBuffer: 20e6 })).stdout.replace(/\f/g, "\n\n");
    } catch {
      /* ENOENT or an unreadable file: try the next option */
    }
  }
  try {
    return (await run(pythonBin(), ["-I", "-c", PYPDF_SCRIPT, src], { env: ENV, maxBuffer: 20e6, timeout: 60_000 })).stdout;
  } catch {
    throw new Error(PDF_UNREADABLE);
  }
}

/** Extract plain text from an uploaded CV, locally: pdftotext (or pypdf) for PDF, pandoc for DOCX, as-is for TXT/MD. */
async function extractText(file: File): Promise<string> {
  const ext = path.extname(file.name).toLowerCase();
  if (ext === ".txt" || ext === ".md") return await file.text();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cv-import-"));
  const src = path.join(tmp, `upload${ext}`);
  try {
    fs.writeFileSync(src, Buffer.from(await file.arrayBuffer()));
    if (ext === ".pdf") return await pdfText(src);
    if (ext === ".docx") return (await run("pandoc", [src, "-t", "plain", "--wrap=none"], { env: ENV, maxBuffer: 20e6 })).stdout;
    throw new Error("Upload a .pdf, .docx, .txt or .md file.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The lossless "CV text -> master CV Markdown" conversion prompt (sent to the provider, or copied in manual mode). */
const conversionPrompt = (raw: string) => `Convert the ENTIRE multi-page resume below into structured Markdown (Master_CV.md), LOSSLESSLY. It becomes the person's master CV: a knowledge bank the job-specific CVs are later selected from, so nothing may be lost or invented.

Process EVERY page from top to bottom, including all earlier roles, dates, education and skills on page 2 or 3. Do NOT summarize, omit or truncate any section, job or year.

Rules:
- Keep the CV's ORIGINAL section titles, in the original order, as "## " headings, word for word (do not rename, merge or split sections, and do not add sections the CV doesn't have).
- Keep EVERY bullet, sentence, achievement, metric, number, date, employer, title, tool and qualifier exactly as written. Do not summarize, shorten, merge, reword or "improve" anything. Fix only obvious PDF extraction artifacts (broken line wraps, stray page numbers, hyphenation splits).
- Format each job as a role header line "### Company | Title | Dates" (using the CV's own words and dates), followed by its bullets as "- " lines. If the original is a paragraph, keep it as written.
- The person's name as "# Name", then the contact details from the CV as "- " lines.
- Never invent anything. Output only the Markdown: no preamble, no code fences, no comments.

<cv_text>
${raw}
</cv_text>`;

/** Upload an existing CV -> a draft Master_CV.md (NOT saved: it opens in the editor for review, then "Save Master CV"). */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file uploaded.");
    if (file.size > 10e6) throw new Error("File too large (max 10 MB).");
    const raw = (await extractText(file)).trim();
    if (raw.length < 200) throw new Error("Couldn't read enough text from that file (is it a scanned image?).");
    const prompt = conversionPrompt(raw);
    // Manual (copy-paste) mode: hand the prompt to the user; they paste the AI chat's reply into the editor and save.
    if (aiMode() === "manual") return Response.json({ manual: true, prompt, chars: raw.length });
    // 32K output tokens: room for a long multi-page CV (a cut-off reply throws instead of returning half a CV).
    const draft = (await llmText({ prompt, maxTokens: 32000, effort: "high" }))
      .replace(/^```\w*\n?|```\s*$/g, "")
      .trim();
    // Zero-token check: every number in the source should survive the conversion. Missing ones are a warning, not an
    // error: the draft is still returned and can be saved as-is (e.g. a dropped page number is fine).
    const kept = new Set(numbersIn(draft).flatMap((n) => [n.value, n.base]));
    const missingNumbers = [...new Set(numbersIn(raw).filter((n) => !kept.has(n.value) && !kept.has(n.base)).map((n) => n.raw))];
    return Response.json({ draft: draft + "\n", chars: raw.length, missingNumbers });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 422 });
  }
}
