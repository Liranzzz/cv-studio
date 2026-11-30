import fs from "node:fs";
import path from "node:path";
import { CV_DIR } from "./folders";
import { llmText } from "./llm";
import { sanitizeCvText } from "./pdf";
import { candidateName, readUserConfig, type UserConfig } from "./userConfig";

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

const SYSTEM = (claudeMd: string, masterCv: string, cfg: UserConfig) => {
  const name = candidateName(cfg);
  const t = cfg.tailoring;
  const forbidden = t.forbidden_strings.filter(Boolean);
  return `You tailor ${name}'s CV for a specific job application.

Follow these project rules exactly. They come from ${name}'s CLAUDE.md:
<claude_md>
${claudeMd}
</claude_md>
${t.pillars.trim() ? `\n${name}'s core positioning pillars (rank which 2-3 the job emphasizes and let that drive the summary, competency order and bullet order):\n<pillars>\n${t.pillars.trim()}\n</pillars>\n` : ""}
The master CV, which is the only source of facts you may use:
<master_cv>
${masterCv}
</master_cv>

How to produce the tailored CV:
- First, silently rank which 2-3 of the core positioning pillars the job description emphasizes most (including "Advantages" / "Nice to have" skills), as CLAUDE.md describes. Do not output the analysis.
- Keep exactly ONE Professional Summary, chosen and lightly adapted to that ranking. Use "## Professional Summary" followed by the chosen paragraph only. Remove any unused option and every "### [OPTION ...]" heading.
- Remove every HTML comment, every internal tag such as [AI_FOCUS], [CORE_PM_UX], [0_TO_1], and any instructional note.
- Preserve facts, dates, ownership, metrics and their attribution. Never add experience, numbers or claims that are not in the master CV. Do not state total years of experience anywhere.
- Keep the header block (name, headline, contact lines) exactly as in the master CV. Never include a personal website or portfolio link (LinkedIn only)${forbidden.length ? `, and never include any of these strings: ${forbidden.map((f) => `"${f}"`).join(", ")}` : ""}.

Employment history: strict reverse-chronological order, relevance-driven depth:
- NEVER reorder roles by relevance. List every employer as its own role, from the most recent down to the earliest, exactly in the master CV's date order.
- Give richer detail (3-5 bullets) to the roles whose domain most strongly matches this job; give the other roles 1-3 high-impact bullets. Never reduce a role to a throwaway line, and never drop a role.
- Inside each role, put the most JD-relevant bullet first. Reorder the Core Competencies blocks so the highest-ranked pillars come first (a Tools block, if any, stays last).
- Mirror the job description's exact domain terminology wherever the master CV truthfully supports it.

Length (2-3 A4 pages; no hard 2-page cutoff):
- ${cfg.pdf.word_min}-${cfg.pdf.word_max} words in total. Running onto a third page is fine when the experience warrants it. Never trim a strong achievement or metric just to save space; cut only weak or irrelevant material, never a role.
- Professional Summary: 3-4 sentences, max 75 words. Core Competencies: max 2 short bullets per block.
- Keep closing sections (education, languages and similar) compact at the end, as in the master CV.

Voice and scanning:
- Write crisp, direct, confident English: active verbs, direct outcomes, short sentences, no stiff academic hedging. No robotic filler ("leading products from ambiguous customer needs through...", "combines X with Y", "leveraging", "spearheaded", "passionate").
- State numbers crisply but keep them 100% truthful to the master CV, including their qualifiers ("estimated", "helped", "one customer" and similar attribution never disappears).
- 5-second scan: in EVERY experience bullet, bold (**...**) 1-2 of its key metrics, customer names or business outcomes. Bold short spans only (never whole sentences), only numbers stated exactly as in the master CV, and no bold in the Summary or Competencies.
- Use the job description's exact terminology (e.g. Product Discovery, Roadmapping, Design Systems, RAG, Evaluation, PLG) in the Summary and top bullets wherever the master CV supports it. Never claim a term the master CV doesn't back up.
- Use plain ASCII Latin letters only (write "AI"): no lookalike Unicode characters or ligatures.
- Output clean Markdown that renders well with pandoc.
${t.custom_instructions.trim() ? `\nAdditional instructions from ${name} (follow them unless they conflict with the factual rules above):\n<custom_instructions>\n${t.custom_instructions.trim()}\n</custom_instructions>\n` : ""}
Reply with the tailored CV Markdown inside one block and nothing else:
<cv>
...the tailored CV Markdown...
</cv>`;
};

/** Safety net: strip anything internal the model might have left in. */
function cleanCv(md: string): string {
  return sanitizeCvText(md)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^#+\s*\[OPTION [AB][^\]]*\]\s*$/gim, "")
    .replace(/\[(AI_FOCUS|CORE_PM_UX|0_TO_1)(:[^\]]*)?\]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim() + "\n";
}

export async function tailorCv(job: { company: string; title: string; jobText: string }) {
  const claudeMd = fs.readFileSync(path.join(CV_DIR, "CLAUDE.md"), "utf8");
  const masterCv = fs.readFileSync(path.join(CV_DIR, "Master_CV.md"), "utf8");
  const text = await llmText({
    system: SYSTEM(claudeMd, masterCv, readUserConfig()),
    prompt: `Company: ${job.company}\nRole title: ${job.title}\n\nJob description (cleaned page text):\n<job_description>\n${job.jobText}\n</job_description>`,
    maxTokens: 64000,
    effort: "high",
  });
  const cv = text.match(/<cv>([\s\S]*?)<\/cv>/)?.[1];
  if (!cv) throw new Error("The AI reply was missing the <cv> block.");

  if ((cv.match(/\[OPTION [AB]/gi) ?? []).length > 1 || /\boption a\b[\s\S]*\boption b\b/i.test(cv))
    throw new Error("The tailored CV still contains both summary options.");
  const cleaned = cleanCv(cv);
  if (/\boption [ab]\b/i.test(cleaned)) throw new Error("The tailored CV still contains both summary options.");
  return { cvMarkdown: cleaned };
}
