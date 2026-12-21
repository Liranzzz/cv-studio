import fs from "node:fs";
import path from "node:path";
import { ACHIEVEMENTS_RE, cvSkeleton, validateTailoredCv, type CvValidation } from "./cvValidate";
import { CV_DIR } from "./folders";
import { aiSettings, llmText } from "./llm";
import { sanitizeCvText } from "./pdf";
import { candidateName, readUserConfig, type UserConfig } from "./userConfig";
import { DEFAULT_LANG, langName, languageRule, type Lang } from "../languages";

/** CLAUDE.md §5.2: map the role title to one of the four standard filename suffixes. */
export function roleSuffix(title: string): "Senior AI PM" | "AI PM" | "Senior PM" | "PM" {
  const senior = /\b(senior|sr\.?|staff|principal|lead|head|group)\b/i.test(title);
  const ai = /\b(ai|genai|gen ai|agentic|llm|machine learning|ml)\b/i.test(title);
  return senior ? (ai ? "Senior AI PM" : "Senior PM") : ai ? "AI PM" : "PM";
}

const ROLE_NAMES = { "Senior AI PM": "Senior AI Product Manager", "AI PM": "AI Product Manager", "Senior PM": "Senior Product Manager", PM: "Product Manager" };

/** CLAUDE.md §5.2: "{Full Name} CV Senior AI Product Manager.md" (spaces only, no "_" or "-"). */
export function cvFileName(title: string, cfg = readUserConfig()) {
  const name = cfg.full_name.replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  return `${name ? `${name} ` : ""}CV ${ROLE_NAMES[roleSuffix(title)]}.md`;
}

const SYSTEM = (claudeMd: string, masterCv: string, cfg: UserConfig, lang: Lang) => {
  // English keeps the original, fully locked rules. Another language translates the headings and narrative, so those
  // lines change; everything about facts stays identical.
  const en = lang === "en";
  const L = langName(lang);
  const name = candidateName(cfg);
  const t = cfg.tailoring;
  const forbidden = t.forbidden_strings.filter(Boolean);
  const skeleton = cvSkeleton(masterCv);
  // e.g. "KEY ACHIEVEMENTS", "Selected Highlights": the heading stays locked, its bullets are rewritten per job.
  const achievements = skeleton.headings.find((h) => ACHIEVEMENTS_RE.test(h));
  // The master's own summary heading, verbatim (e.g. "PROFESSIONAL SUMMARY"): headings are validated exactly.
  const summary = skeleton.headings.find((h) => /summary|profile/i.test(h)) ?? "Professional Summary";
  return `You tailor ${name}'s CV for a specific job application.

Follow these project rules exactly. They come from ${name}'s CLAUDE.md:
<claude_md>
${claudeMd}
</claude_md>
${t.pillars.trim() ? `\n${name}'s core positioning pillars (rank which 2-3 the job emphasizes and let that drive the summary, competency order and bullet order):\n<pillars>\n${t.pillars.trim()}\n</pillars>\n` : ""}
The master CV is a knowledge bank, not a template: it holds every fact you may use, usually far more than one CV needs, and you draw on any part of it. It is the only source of facts:
<master_cv>
${masterCv}
</master_cv>

${
    en
      ? `LOCKED DOCUMENT SKELETON (taken from the master CV; copy it exactly):
- Top-level section headings, exactly these, in exactly this order, with exactly this wording (never rename, merge, split, reorder, drop or add a "## " section; e.g. never turn one section into a different taxonomy). The headings are locked; what you write under the summary and highlight headings is not (see below):
${skeleton.headings.map((h) => `  ## ${h}`).join("\n")}
${skeleton.roles.length ? `- Role headers, verbatim (company names, titles and date ranges character for character), every one of them, in exactly this order:\n${skeleton.roles.map((r) => `  ### ${r}`).join("\n")}\n` : ""}`
      : `LOCKED DOCUMENT SKELETON (taken from the master CV; the CV is written in ${L}):
- Exactly these top-level "## " sections, in exactly this order, one heading per section, each heading translated naturally into ${L} (never merge, split, reorder, drop or add a section). Wherever the rules below name a heading, they mean its ${L} translation:
${skeleton.headings.map((h) => `  ## ${h}`).join("\n")}
${skeleton.roles.length ? `- Every role header, in exactly this order, keeping the "### Company | Title | Dates" structure: company names and date ranges character for character, the title translated into ${L} only where that is the norm (keep it in English otherwise):\n${skeleton.roles.map((r) => `  ### ${r}`).join("\n")}\n` : ""}`
  }
CLOSED-WORLD GROUNDING (strict):
- You may select, combine, reorder and rephrase facts from anywhere in the master CV (any role, project, summary option or competency block) to highlight what matters for this job.
- You MUST NOT invent anything: no metric, percentage, revenue figure, team size, customer, employer, title, date, tool or technology that is not explicitly in the master CV. Every number you write must appear in the master CV (same figure; "400K" for "400,000" is fine).
- If the job asks for something the master CV doesn't show, leave it out rather than imply it.

How to produce the tailored CV:
- First, silently identify the job description's top 3-4 requirements (including "Advantages" / "Nice to have" skills) and rank which 2-3 of the core positioning pillars it emphasizes most. Do not output the analysis.
- Synthesize, never copy: write the Professional Summary (and any highlights / key achievements section the master CV has) fresh for this job. Never paste a summary paragraph or highlight bullet from the master CV verbatim. Build it to answer the job's top 3-4 requirements directly, using the strongest supporting facts and metrics from anywhere in the master CV, including earlier roles. Any summary options in the master CV (e.g. "[OPTION A]" / "[OPTION B]") are source material to draw from, not alternatives to pick; this overrides any instruction elsewhere to choose one of them.
- Output exactly ONE summary: "## ${summary}" followed by one paragraph. No option headings and no "### [OPTION ...]" lines.
${achievements ? `- "## ${achievements}": keep this heading exactly, but never copy its bullets from the master CV verbatim. Write 3-4 quantified bullets synthesized for this job: each one directly addresses one of the job's top priorities, draws its facts from anywhere in the master CV (any role, any period), and bolds (**...**) 1-2 of its metrics or outcomes, stated exactly as in the master CV with their qualifiers. Order them scope first: (1) the broadest domain or architecture ownership that matches the job's primary focus, (2) then deep execution case studies, (3) then 0->1 and revenue outcomes. No two bullets may repeat the same achievement or metric.\n` : ""}- Remove every HTML comment, every internal tag such as [AI_FOCUS], [CORE_PM_UX], [0_TO_1], and any instructional note.
- Preserve facts, dates, ownership, metrics and their attribution. Never add experience, numbers or claims that are not in the master CV. Do not state total years of experience anywhere.
- Keep the header block (name, ${en ? "headline, " : ""}contact lines) exactly as in the master CV${en ? "" : ` (translate only the headline into ${L})`}. Never include a personal website or portfolio link (LinkedIn only)${forbidden.length ? `, and never include any of these strings: ${forbidden.map((f) => `"${f}"`).join(", ")}` : ""}.

Employment history: strict reverse-chronological order, relevance-driven depth (across all dates):
- NEVER reorder roles by relevance. List every employer as its own role, from the most recent down to the earliest, exactly in the master CV's date order.
- Allocate depth by alignment with this job, never by age. A highly relevant earlier role gets as much depth as a recent one: never compress a role just because it is older.
- High-relevance roles: 4-5 detailed bullets. Lower-relevance roles: 1-2 high-impact bullets. Never reduce a role to a throwaway line, and never drop a role.
- Inside each role, put the most JD-aligned bullet first. Reorder the Core Competencies blocks so the highest-ranked pillars come first (a Tools block, if any, stays last).
- Mirror the job description's exact domain terminology wherever the master CV truthfully supports it.

Length (2-3 A4 pages; no hard 2-page cutoff):
- ${cfg.pdf.word_min}-${cfg.pdf.word_max} words in total. Running onto a third page is fine when the experience warrants it. Never trim a strong achievement or metric just to save space; cut only weak or irrelevant material, never a role.
- Professional Summary: 3-4 sentences, max 75 words. Core Competencies: max 2 short bullets per block.
- Keep closing sections (education, languages and similar) compact at the end, as in the master CV.

Voice and scanning:
- Write crisp, direct, confident ${L}: active verbs, direct outcomes, short sentences, no stiff academic hedging. No robotic filler ("leading products from ambiguous customer needs through...", "combines X with Y", "leveraging", "spearheaded", "passionate").
- State numbers crisply but keep them 100% truthful to the master CV, including their qualifiers ("estimated", "helped", "one customer" and similar attribution never disappears).
- 5-second scan: in EVERY experience bullet, bold (**...**) 1-2 of its quantified metrics or business outcomes (a customer name if the bullet has no number). Bold short spans only (never whole sentences), only numbers stated exactly as in the master CV, and no bold in the Summary or Competencies.${achievements ? ` The same bolding applies to every "${achievements}" bullet.` : ""}
- Use the job description's exact terminology (e.g. Product Discovery, Roadmapping, Design Systems, RAG, Evaluation, PLG) in the Summary and top bullets wherever the master CV supports it. Never claim a term the master CV doesn't back up.
- ${en ? `Use plain ASCII Latin letters only (write "AI")` : `Write every Latin-script term (AI, RAG, SaaS, names) in plain ASCII letters`}: no lookalike Unicode characters or ligatures.
- Output clean Markdown that renders well with pandoc.
${t.custom_instructions.trim() ? `\nAdditional instructions from ${name} (follow them unless they conflict with the factual rules above):\n<custom_instructions>\n${t.custom_instructions.trim()}\n</custom_instructions>\n` : ""}
${en ? "" : `${languageRule(lang)}\n\n`}BEFORE WRITING, work through these 4 steps privately. They guide your choices; never write them out:
1. JD decomposition: extract (a) the actual product and user problems, (b) the expected ownership and seniority, (c) must-have vs nice-to-have skills, (d) the users, buyers and collaborators, (e) the expected technical and hands-on depth, (f) the business outcomes. Repeated buzzwords never outweigh the core ownership requirements.
2. Central positioning: choose ONE coherent positioning that both the job and the master CV support, and let it drive the summary${achievements ? `, the "${achievements}" order (scope first)` : ""}, competency order and bullet order.
3. Candidate bullet evaluation: score candidate achievements on (a) direct relevance to this job over broad similarity, (b) clarity of personal ownership, using the master CV's own verb ("led", "owned", "helped lead", "partnered", "contributed"; never upgrade it), (c) specificity of scope plus a documented outcome, (d) zero redundancy across bullets. Keep the winners.
4. Anti-overclaiming audit, before writing the CV: every claim is grounded in the master CV; every metric stays attached to its own initiative (never combine unrelated initiatives into false causality); customer savings stay separate from company revenue; estimates stay labeled as estimates; the job's vocabulary is used only where the master CV truly supports it (adjacent experience never becomes domain expertise: UX for a domain is not ownership of its infrastructure, AI-assisted prototypes are not production engineering, executing a company decision is not owning it; follow any domain guardrails in CLAUDE.md); ${name} reads clearly as a Product Manager with real technical depth; bold metrics are intact${forbidden.length ? " and none of the forbidden strings appear" : ""}.

Reply with the tailored CV Markdown inside one block and nothing else:
<cv>
...the tailored CV Markdown...
</cv>`;
};

/** Safety net: a reply that still includes an <analysis> notes block never puts it in the CV (also handles an unclosed one). */
const stripAnalysis = (text: string) =>
  text.replace(/<analysis>[\s\S]*?<\/analysis>/gi, "").replace(/<analysis>[\s\S]*?(?=<cv>|$)/gi, ""); // closed blocks first

/** Safety net: strip anything internal the model may have left in. */
function cleanCv(md: string): string {
  return sanitizeCvText(md)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^#+\s*\[OPTION [AB][^\]]*\]\s*$/gim, "")
    .replace(/\[(AI_FOCUS|CORE_PM_UX|0_TO_1)(:[^\]]*)?\]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim() + "\n";
}

export type TailorResult = { cvMarkdown: string; validation: CvValidation & { repaired: boolean } };

/** The <cv> block of a reply; <analysis> (and any other block, e.g. a stray <note>) is discarded. */
function extractCv(text: string): string {
  const cv = stripAnalysis(text).match(/<cv>([\s\S]*?)<\/cv>/)?.[1];
  if (!cv) throw new Error("The AI reply was missing the <cv> block.");
  if ((cv.match(/\[OPTION [AB]/gi) ?? []).length > 1 || /\boption a\b[\s\S]*\boption b\b/i.test(cv))
    throw new Error("The tailored CV still contains both summary options.");
  const cleaned = cleanCv(cv);
  if (/\boption [ab]\b/i.test(cleaned)) throw new Error("The tailored CV still contains both summary options.");
  return cleaned;
}

/**
 * Tailor the master CV to one job, then validate it (zero tokens: cvValidate.ts). If the skeleton, the numbers or
 * the bold metrics are off, run ONE corrective pass listing the exact violations. Whatever still fails is returned
 * in `validation.violations` so the UI can warn; the CV is saved either way.
 */
type TailorJob = { company: string; title: string; jobText: string; lang?: Lang };

/** The schema-locked tailoring prompt: system rules (CLAUDE.md + Master_CV.md + locked skeleton) and the job. */
function tailorPrompts(job: TailorJob) {
  const claudeMd = fs.readFileSync(path.join(CV_DIR, "CLAUDE.md"), "utf8");
  const masterCv = fs.readFileSync(path.join(CV_DIR, "Master_CV.md"), "utf8");
  const system = SYSTEM(claudeMd, masterCv, readUserConfig(), job.lang ?? DEFAULT_LANG);
  const prompt = `Company: ${job.company}\nRole title: ${job.title}\n\nJob description (cleaned page text):\n<job_description>\n${job.jobText}\n</job_description>`;
  return { system, prompt, masterCv };
}

/** Manual (copy-paste) mode: the same prompt as one message to paste into any AI chat (ChatGPT, Claude, Gemini…). */
export function manualTailorPrompt(job: TailorJob): string {
  const { system, prompt } = tailorPrompts(job);
  return `${system}\n\n=== THE JOB ===\n\n${prompt}\n\nRemember: reply with the complete tailored CV Markdown inside <cv>...</cv> and nothing else.`;
}

/**
 * The CV Markdown in a reply that may not follow the <cv> format: chats and local models (Ollama) wrap it in <cv> tags
 * (as asked), an unclosed <cv>, a ```markdown fence, or plain Markdown with chatter before the "# Name" line.
 */
function lenientCvBody(reply: string): string {
  const text = stripAnalysis(reply); // the reply may include the <analysis> notes
  const tagged = text.match(/<cv>([\s\S]*?)(?:<\/cv>|$)/)?.[1];
  const fenced = text.match(/```[\w-]*\n([\s\S]*?)(?:```|$)/)?.[1];
  let body = (tagged ?? fenced ?? text).trim();
  const heading = body.search(/^# /m);
  if (heading > 0) body = body.slice(heading);
  return body;
}

/** A provider's reply -> the CV, accepting untagged Markdown; a clear hint when there's no usable CV in it. */
function extractAiCv(reply: string): string {
  const body = lenientCvBody(reply);
  if (body.length >= 200 && /^#{1,2} /m.test(body)) return extractCv(`<cv>${body}</cv>`);
  const ollama = aiSettings().provider === "ollama";
  throw new Error(
    ollama
      ? `The local model didn't return a usable CV${body ? "" : " (empty reply)"}. Small models often can't follow the CV format: try qwen2.5:14b or llama3.1:8b (\`ollama pull qwen2.5:14b\`), then pick it in Profile & Settings ⚙️ → AI Provider.`
      : `The AI didn't return a usable CV${body ? "" : " (empty reply)"}. Try again, or pick a stronger model in Profile & Settings ⚙️ → AI Provider.`,
  );
}

/** Manual mode: turn a pasted AI reply into the CV (with or without the <cv> tags) and run the same zero-token checks. */
export function finishManualCv(reply: string, lang: Lang = DEFAULT_LANG): TailorResult {
  const masterCv = fs.readFileSync(path.join(CV_DIR, "Master_CV.md"), "utf8");
  const cvMarkdown = extractCv(`<cv>${lenientCvBody(reply)}</cv>`);
  if (cvMarkdown.trim().length < 200) throw new Error("That reply looks too short to be a full CV. Copy the AI's entire answer and paste it again.");
  return { cvMarkdown, validation: { ...validateTailoredCv(masterCv, cvMarkdown, { translated: lang !== "en" }), repaired: false } };
}

export async function tailorCv(job: TailorJob): Promise<TailorResult> {
  const { system, prompt, masterCv } = tailorPrompts(job);

  const translated = (job.lang ?? DEFAULT_LANG) !== "en";
  const first = extractAiCv(await llmText({ system, prompt, maxTokens: 64000, effort: "high" }));
  const check = validateTailoredCv(masterCv, first, { translated });
  if (check.ok) return { cvMarkdown: first, validation: { ...check, repaired: false } };

  const repairPrompt = `${prompt}

Your previous draft (below) broke these rules:
${check.violations.map((v) => `- ${v}`).join("\n")}

<previous_cv>
${first}
</previous_cv>

Return the corrected, complete CV. Fix exactly these problems and keep everything else as it was. Reply with the CV inside <cv>...</cv> and nothing else.`;
  try {
    const second = extractAiCv(await llmText({ system, prompt: repairPrompt, maxTokens: 64000, effort: "high" }));
    const recheck = validateTailoredCv(masterCv, second, { translated });
    // Keep whichever draft has fewer problems.
    return recheck.violations.length <= check.violations.length
      ? { cvMarkdown: second, validation: { ...recheck, repaired: true } }
      : { cvMarkdown: first, validation: { ...check, repaired: false } };
  } catch {
    return { cvMarkdown: first, validation: { ...check, repaired: false } };
  }
}
