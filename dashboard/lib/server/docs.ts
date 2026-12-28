import fs from "node:fs";
import path from "node:path";
import { COVER_LETTER_MAX_WORDS, COVER_LETTER_MIN_WORDS, DOC_META, docStats, docWarnings, type DocKind } from "@/lib/docs";
import { CV_DIR, CV_FILE_RE, safeFolder } from "./folders";
import { findJobForFolder } from "./jobText";
import { llmText } from "./llm";
import { stripForbidden } from "./pdf";
import { candidateName, portfolioHookRule, readUserConfig, type UserConfig } from "./userConfig";
import { DEFAULT_LANG, languageRule, type Lang } from "../languages";

/** Cover letter signature (CLAUDE.md §6) from Profile & Settings: name, email, phone, LinkedIn. */
const signature = (cfg: UserConfig) => [cfg.full_name, cfg.email, cfg.phone, cfg.linkedin_url].map((x) => x?.trim()).filter(Boolean).join("\n");

export const isDocKind = (k: unknown): k is DocKind => k === "cover" || k === "note";

/** The document's text for a folder: the current file (Cover_Letter.md / Personal_Note.md), else the legacy one. */
export function readDoc(folder: string, kind: DocKind): { text: string; file: string | null } {
  const dir = safeFolder(folder);
  for (const name of [DOC_META[kind].file, DOC_META[kind].legacyFile]) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return { text: fs.readFileSync(p, "utf8"), file: name };
  }
  return { text: "", file: null };
}

/** Save always writes the current file name; a legacy file is left untouched on disk. */
export function saveDoc(folder: string, kind: DocKind, text: string) {
  fs.writeFileSync(path.join(safeFolder(folder), DOC_META[kind].file), text);
  return docResult(kind, text);
}

export const docResult = (kind: DocKind, text: string) => ({ text, file: DOC_META[kind].file, stats: docStats(kind, text), warnings: docWarnings(kind, text) });

/** A CLAUDE.md section, read fresh on every generation so edits to the rules apply immediately. */
function claudeSection(n: 6 | 7): string {
  const claudeMd = fs.readFileSync(path.join(CV_DIR, "CLAUDE.md"), "utf8");
  const match = claudeMd.match(new RegExp(`## ${n}\\. On-Demand [^\\n]*Guidelines[\\s\\S]*?(?=\\n---\\n|\\n## |$)`));
  if (!match) throw new Error(`Section ${n} is missing from ~/CV/CLAUDE.md.`);
  return match[0].trim();
}

/** Enforce the hard rules in code: no em/en dashes, no model-written opening or signature. */
function cleanBody(raw: string, cfg: UserConfig): string {
  const name = cfg.full_name.trim();
  return stripForbidden(raw, cfg.tailoring.forbidden_strings)
    .replace(/^```\w*\n?|```$/g, "")
    .split("\n")
    .filter((l) => !/^(hi|hey|hello)\b.*(team|,)\s*\S*$/i.test(l.trim()))
    .join("\n")
    .split(new RegExp(`\\n(?=(?:${name ? name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "|" : ""}Best,?|Thanks,?|Cheers,?)\\s*$)`, "m"))[0] // drop a signature / sign-off if the model added one
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1-$2") // ranges: 3–4 -> 3-4
    .replace(/\s*[—–]\s*/g, ", ") // any other em/en dash becomes a comma
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The cover letter's fixed opening line, in the letter's language. */
const GREETING: Record<Lang, (company: string) => string> = {
  en: (c) => `Hi ${c} team 👋`,
  he: (c) => `היי צוות ${c} 👋`,
  de: (c) => `Hallo ${c} Team 👋`,
  fr: (c) => `Bonjour l'équipe ${c} 👋`,
  es: (c) => `Hola, equipo de ${c} 👋`,
  nl: (c) => `Hoi ${c} team 👋`,
  pt: (c) => `Olá, equipe ${c} 👋`,
};

/** Generate a cover letter (§6) or personal outreach note (§7) from the master CV, the tailored CV and the JD. */
export async function generateDoc(folder: string, kind: DocKind, cvFile?: string, lang: Lang = DEFAULT_LANG) {
  const rule = languageRule(lang);
  const langLine = rule ? `\n${rule}\n` : "";
  const cfg = readUserConfig();
  const name = candidateName(cfg);
  const dir = safeFolder(folder);
  const job = findJobForFolder(folder);
  const company = job?.company ?? folder.replace(/_/g, " ");
  const cvName = cvFile && CV_FILE_RE.test(cvFile) && fs.existsSync(path.join(dir, cvFile)) ? cvFile : fs.readdirSync(dir).find((f) => CV_FILE_RE.test(f));
  const tailoredCv = cvName ? fs.readFileSync(path.join(dir, cvName), "utf8") : "";
  const masterCv = fs.readFileSync(path.join(CV_DIR, "Master_CV.md"), "utf8");
  const examples = (kind === "cover" ? cfg.tailoring.cover_letter_examples : cfg.tailoring.outreach_examples).trim();

  const hook = portfolioHookRule(cfg);
  const context = `Master CV (the only source of career facts):
<master_cv>
${masterCv}
</master_cv>

${tailoredCv ? `The CV already tailored for this application:\n<tailored_cv>\n${tailoredCv}\n</tailored_cv>\n` : ""}
${job ? `The job description${job.title ? ` (${job.title})` : ""}:\n<job_description>\n${job.jobText.slice(0, 20000)}\n</job_description>\n` : `No job description is on file; work from what the tailored CV and the company name suggest, and keep it concrete.\n`}
${hook ? `${hook}\n` : ""}${examples ? `${name}'s own style examples. Match their tone, rhythm and plainness; never copy their facts or sentences:\n<style_examples>\n${examples}\n</style_examples>\n` : ""}`;

  if (kind === "cover") {
    const prompt = `Write the body of a cover letter from ${name} to ${company}.

Follow these rules exactly (Section 6 of ${name}'s CLAUDE.md):
<rules>
${claudeSection(6)}
</rules>

${context}
${langLine}
Output only the four paragraphs of the body, separated by blank lines, ${COVER_LETTER_MIN_WORDS}-${COVER_LETTER_MAX_WORDS} words in total.
Do not write the "${GREETING[lang](company).replace(" 👋", "")}" opening or the signature; they are added automatically.
Never use an em dash or an en dash anywhere. No preamble, no notes, no Markdown.`;
    const body = cleanBody(await llmText({ prompt, maxTokens: 16000, effort: "high" }), cfg);
    return saveDoc(folder, kind, `${GREETING[lang](company)}\n\n${body}\n\n${signature(cfg)}\n`);
  }

  const prompt = `Write a personal outreach note from ${name} to the recruiter or hiring manager at ${company}.

Follow these rules exactly (Section 7 of ${name}'s CLAUDE.md):
<rules>
${claudeSection(7)}
</rules>

${context}${langLine}
Output only the 3-4 sentences of the note as one paragraph: no greeting, no sign-off, no preamble, no Markdown.
Never use an em dash or an en dash anywhere.`;
  return saveDoc(folder, kind, cleanBody(await llmText({ prompt, maxTokens: 16000, effort: "high" }), cfg) + "\n");
}

/**
 * The optional extras after a CV is (re)generated: off by default, each only when its checkbox was ticked.
 * A failure here never fails the CV itself; it is reported back as a message.
 */
export async function generateExtras(folder: string, cvFile: string, opts: { coverLetter?: unknown; outreachNote?: unknown }, lang: Lang = DEFAULT_LANG) {
  const kinds: DocKind[] = [...(opts.coverLetter === true ? (["cover"] as const) : []), ...(opts.outreachNote === true ? (["note"] as const) : [])];
  const results = await Promise.allSettled(kinds.map((k) => generateDoc(folder, k, cvFile, lang)));
  return {
    generated: kinds.filter((_, i) => results[i].status === "fulfilled"),
    errors: kinds.flatMap((k, i) => (results[i].status === "rejected" ? [`${DOC_META[k].label}: ${(results[i] as PromiseRejectedResult).reason?.message ?? "failed"}`] : [])),
  };
}
