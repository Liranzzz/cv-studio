import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { CURRENT_CV_FILE_RE, CV_DIR } from "./folders";
import { toolPath } from "./python";
import { readUserConfig } from "./userConfig";

const run = promisify(execFile);
const STYLE_CSS = path.join(CV_DIR, "style.css");

// Cyrillic/Greek letters that look like Latin ones ("Н.І.Т." for "H.I.T."), typographic ligatures and invisible
// characters. Any of them breaks ATS keyword matching, so the CV text is forced to plain Latin before rendering.
const LOOKALIKES: Record<string, string> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", І: "I", Ј: "J", Ѕ: "S", У: "Y",
  а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", і: "i", ј: "j", ѕ: "s", у: "y", һ: "h", ԁ: "d",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X", ο: "o",
  "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", " ": " ", "​": "", "‌": "", "‍": "", "﻿": "",
};
const LOOKALIKE_RE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`, "g");

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEP = "[|·•]";

/** Clean one line that mentions a forbidden string: drop the link/URL, then any label or separator it leaves behind. */
function stripForbiddenLine(line: string, term: string): string {
  const t = esc(term);
  let out = line
    .replace(new RegExp(`\\[[^\\]]*\\]\\([^)]*${t}[^)]*\\)`, "gi"), "") // [Portfolio](https://site.com)
    .replace(new RegExp(`<(?:https?:\\/\\/)?(?:www\\.)?${t}[^>\\s]*>`, "gi"), "") // <https://site.com>
    .replace(new RegExp(`(?:https?:\\/\\/)?(?:www\\.)?${t}[^\\s|)>,;]*`, "gi"), ""); // bare URL / domain / string
  // A label now pointing at nothing ("Portfolio:", "🌐 Website") right before a separator or the end of the line.
  out = out.replace(new RegExp(`(^|${SEP})([ \\t]*(?:[-*+][ \\t]+)?)[^|·•\\n]{0,4}?\\b(?:portfolio|website|web site|site)[ \\t]*:?[ \\t]*(?=${SEP}|$)`, "gi"), "$1$2");
  // A segment left with only an icon or punctuation ("· 🌐") after its link was removed.
  out = out.replace(new RegExp(`(${SEP})[^\\p{L}\\p{N}|·•\\n]*(?=${SEP}|$)`, "gu"), "$1");
  return out
    .replace(new RegExp(`[ \\t]*(${SEP})(?:[ \\t]*${SEP})+`, "g"), " $1") // "a |  | b" -> "a | b"
    .replace(new RegExp(`^([ \\t]*(?:[-*+][ \\t]+)?)${SEP}[ \\t]*`), "$1") // leading separator
    .replace(new RegExp(`[ \\t]*${SEP}[ \\t]*$`), "") // trailing separator
    .replace(/(\S)[ \t]*\|[ \t]*(?=\S)/g, "$1 | ") // even spacing around |
    .replace(/[ \t]{2,}/g, " ")
    .trimEnd();
}

/**
 * Remove every occurrence of the user's forbidden strings (Profile & Settings → Forbidden URLs/Strings, e.g. a
 * portfolio domain): Markdown links, <autolinks>, bare URLs with or without www./https://, and labels left behind.
 * Only lines containing a forbidden string are touched; a line or list item left empty is dropped.
 */
export function stripForbidden(md: string, terms: string[]): string {
  for (const term of terms.map((x) => x.trim().replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")).filter((x) => x.length >= 3)) {
    const re = new RegExp(esc(term), "i");
    if (!re.test(md)) continue;
    const refDef = new RegExp(`^[ \\t]*\\[[^\\]]+\\]:[ \\t]*\\S*${esc(term)}`, "i");
    md = md
      .split("\n")
      .flatMap((line) => {
        if (!re.test(line)) return [line];
        if (refDef.test(line)) return []; // reference definition
        const out = stripForbiddenLine(line, term);
        return /^[ \t]*(?:[-*+][ \t]*)?:?[ \t]*$/.test(out) ? [] : [out];
      })
      .join("\n");
  }
  return md;
}

/** The user's forbidden strings, applied (used by every save/render). */
export const stripPortfolio = (md: string) => stripForbidden(md, readUserConfig().tailoring.forbidden_strings);

/** Make CV text ATS-safe: lookalike characters to ASCII Latin ("Н.І.Т." -> "H.I.T."), no forbidden strings. */
export function sanitizeCvText(md: string): string {
  return stripPortfolio(md.replace(LOOKALIKE_RE, (c) => LOOKALIKES[c]));
}

const ENV = {
  ...process.env,
  // ~/CV/.venv first (setup.sh installs weasyprint there), then Homebrew and a python.org install's scripts.
  PATH: toolPath(`/Library/Frameworks/Python.framework/Versions/Current/bin:${process.env.PATH ?? ""}`),
  // WeasyPrint on this Mac (Apple Silicon, Homebrew Pango) can't find its native libraries without this.
  DYLD_FALLBACK_LIBRARY_PATH: "/opt/homebrew/lib",
};

/** True when Hebrew letters outnumber Latin ones (English terms like "AI" or "SaaS" inside a Hebrew CV don't flip it). */
export function isMostlyHebrew(text: string): boolean {
  const hebrew = text.match(/[\u0590-\u05FF]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return hebrew > latin;
}

export const PANDOC_MISSING = "pandoc is required for PDF export. Install it with: brew install pandoc (then restart the dashboard).";

/**
 * pandoc's path: Homebrew locations first (Next.js launched outside a login shell often has no Homebrew on PATH, like
 * pdftotext in master-cv/route.ts), then PATH. Throws PANDOC_MISSING when none of them exists.
 */
function pandocBin(): string {
  const brew = ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc"].find((p) => fs.existsSync(p));
  if (brew) return brew;
  const onPath = (ENV.PATH ?? "").split(path.delimiter).map((d) => path.join(d, process.platform === "win32" ? "pandoc.exe" : "pandoc")).find((p) => fs.existsSync(p));
  if (onPath) return onPath;
  throw new Error(PANDOC_MISSING);
}

async function pageCount(pdfPath: string): Promise<number | null> {
  try {
    const { stdout } = await run("pdfinfo", [pdfPath], { env: ENV });
    return Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]) || null;
  } catch {
    return null;
  }
}

/**
 * Markdown -> PDF with pandoc + weasyprint + ~/CV/style.css (the CLAUDE.md pipeline).
 * The Markdown is sanitized in place first. Returns the page count (shown in CV Studio; 2-3 pages is normal).
 * `pagetitle` names the document without pandoc printing an extra title heading above the CV.
 */
export async function renderPdf(mdPath: string): Promise<{ pdfPath: string; pages: number | null }> {
  const md = fs.readFileSync(mdPath, "utf8");
  const clean = sanitizeCvText(md);
  if (clean !== md) fs.writeFileSync(mdPath, clean);
  // A Hebrew CV renders right-to-left (<html lang="he" dir="rtl">, see style.css). Detected from the text itself, so a
  // later manual edit + "Save & Re-render PDF" keeps the direction without storing the language anywhere.
  const rtl = isMostlyHebrew(clean);

  const pdfPath = mdPath.replace(/\.md$/, ".pdf");
  await run(
    pandocBin(),
    [mdPath, "-f", "markdown", "-t", "html5", "--standalone", "--metadata", `pagetitle=${readUserConfig().full_name.trim() || "My"} CV`, ...(rtl ? ["--metadata", "lang=he", "--metadata", "dir=rtl"] : []), "--css", STYLE_CSS, "--pdf-engine=weasyprint", "-o", pdfPath],
    { timeout: 120_000, env: ENV },
  );
  return { pdfPath, pages: await pageCount(pdfPath) };
}

/**
 * An older CV's same-name PDF (e.g. "Liran Zehavi CV - PM.pdf") may be the one actually submitted:
 * keep a " (original).pdf" copy before the first time the dashboard overwrites it.
 */
export function backupOriginalPdf(mdPath: string) {
  const pdfPath = mdPath.replace(/\.md$/, ".pdf");
  const backupPath = mdPath.replace(/\.md$/, " (original).pdf");
  if (!CURRENT_CV_FILE_RE.test(path.basename(mdPath)) && fs.existsSync(pdfPath) && !fs.existsSync(backupPath)) {
    fs.copyFileSync(pdfPath, backupPath);
  }
}

