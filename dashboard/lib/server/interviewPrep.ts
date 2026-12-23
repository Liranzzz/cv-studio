import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CV_DIR, listCompanyFolders, pinCooldownClock, safeFolder } from "./folders";
import { findJobForFolder } from "./jobText";
import { llmText } from "./llm";
import { pythonBin } from "./python";
import { MASTER_CV_PATH } from "./settings";
import { candidateName, readUserConfig } from "./userConfig";
import { DEFAULT_LANG, isRtl, langName, type Lang } from "../languages";
import { INTERVIEWER_NOTE_MAX, INTERVIEW_STAGES, type InterviewStage } from "../interviewStages";
import { listInterviews, summarizeActiveLearnings } from "./interviewLoop";

/** How each round reshapes the whole workspace (meta.sub, emergency card, tiles/cards and their order, questions, checklist, terms). */
const STAGE_FOCUS: Record<InterviewStage, string> = {
  hr: `HR / recruiter screen. Build the deck around: a crisp 60-90 second career narrative; why this move and why now (an honest, positive reason for leaving); motivation and why this company; culture, collaboration and working style; compensation expectations, notice period and logistics (how to answer without anchoring low or dodging); handling red flags (gaps, short tenures, domain switches). Keep technical depth light: terms only for words a recruiter may use. Questions to ask: the process and next steps, the team, what success looks like in the first months.`,
  hiring_manager: `Hiring manager / intro round. Balance high-level impact with ownership: 2-3 flagship stories of product or role ownership with outcomes; how the candidate would approach this role's strategy and first 90 days; why this company and the domain fit; leadership, influence without authority and stakeholder management. Questions to ask: thoughtful discovery questions for the manager (team challenges, current priorities, how they measure success, how decisions get made).`,
  professional: `Professional / deep-dive round with a practitioner or peer. Go deep: concrete execution and methodology ("how did you actually build or solve X?"); architecture, workflow and system trade-offs, including the alternatives rejected and why; metrics, experiments, failures and what changed afterwards. Prepare layered answers (the headline, then two levels deeper) for probing follow-ups, and fill terms richly with the domain and technical vocabulary this round will use. Questions to ask: their stack and workflow, quality bar, current hardest problems.`,
  executive: `Executive / VP / founder round. Elevate everything: strategic business outcomes and ROI first, 0→1 bets and how they were chosen, cross-org alignment and decisions under uncertainty, a point of view on the market and competition (labeled as hypothesis). Answers lead with the business result in one sentence, then the proof. Questions to ask: sharp company-level questions (strategy, biggest bets and risks, what would make this hire a clear win in a year).`,
};

/** The round section of the prompt: the chosen stage (or the original generic assumption) plus the interviewer note. */
function roundRules(stage?: InterviewStage, note?: string) {
  const who = note?.replace(/\s+/g, " ").trim().slice(0, INTERVIEWER_NOTE_MAX);
  const label = stage ? INTERVIEW_STAGES.find((s) => s.id === stage)!.label : null;
  const round = stage
    ? `- The round: ${STAGE_FOCUS[stage]} Adapt every part of the workspace to this round: meta.sub (name the round${who ? " and the interviewer" : ""}), the emergency card, which interview tiles and cards exist and their order, the questions card, the readiness checklist and the terms.`
    : `- The round type is unknown. Assume a hiring-manager round that also covers the recruiter screen, and build the interviewer section from the role title as a clearly labeled hypothesis.`;
  const person = who
    ? `\n- The interviewer, as described by the candidate: "${who}". Tailor the framing, the examples you emphasize and the questions to this person and their role. Anything you infer about them beyond this note is a hypothesis (🔶).`
    : stage
      ? `\n- The interviewer is not named: build the interviewer section from the round and the role title as a clearly labeled hypothesis.`
      : "";
  return { rules: `${round}${person}\n- Keep the readiness-gate time generic.`, roundLine: label ?? "unknown (see above)", interviewerLine: who ? `${who} (as described by the candidate)` : "unknown (see above)" };
}

/**
 * Interview Prep workspace (bundled skill in ~/CV/interview_prep/): the AI writes ONE content JSON, and
 * interview_prep/scripts/build.py validates it and injects it into the fixed template, giving <Company>/interview_prep.html.
 * The candidate context is built from Master_CV.md, CLAUDE.md, user_config.json and the exact CV sent to this company.
 */
const SKILL_DIR = path.join(CV_DIR, "interview_prep");
const BUILD_PY = path.join(SKILL_DIR, "scripts", "build.py");
export const PREP_HTML = "interview_prep.html";
export const PREP_JSON = "interview_prep.json";
const run = promisify(execFile);

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

/** The tailored CV that went to this company: the most recently edited CV Markdown in its folder. */
function sentCv(folder: string, dir: string): { file: string; text: string } | null {
  const files = listCompanyFolders().find((f) => f.name === folder)?.cvFiles ?? [];
  const latest = files
    .map((file) => ({ file, mtime: fs.statSync(path.join(dir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  return latest ? { file: latest.file, text: read(path.join(dir, latest.file)) } : null;
}

/** Everything the prompt needs for one company folder. Throws a user-facing message when an essential input is missing. */
function prepInputs(folder: string, companyOverride?: string) {
  const dir = safeFolder(folder);
  const job = findJobForFolder(folder);
  if (!job?.jobText) throw new Error("No job description on file for this company. Add it with Edit JD 📄 in CV Studio first.");
  const masterCv = read(MASTER_CV_PATH);
  if (!masterCv.trim()) throw new Error("Master_CV.md is missing. Add it in Settings → Profile & Master CV first.");
  const status = listCompanyFolders().find((f) => f.name === folder);
  return {
    dir,
    // The JD file's "Company:" header is the most precise name; the UI's display name is only a fallback.
    company: job.source === "folder" && job.company !== folder.replace(/_/g, " ") ? job.company : companyOverride?.trim() || job.company,
    title: job.title ?? "the role in the job description",
    jobText: job.jobText,
    masterCv,
    claudeMd: read(path.join(CV_DIR, "CLAUDE.md")),
    cv: sentCv(folder, dir),
    status: status?.status ?? "Applied",
    appliedAt: status?.appliedAt ?? null,
  };
}

/** The full generation prompt (also what Manual mode copies into a web chat). */
export type PrepFocus = { stage?: InterviewStage; interviewerNote?: string };

export function interviewPrepPrompt(folder: string, companyOverride?: string, lang: Lang = DEFAULT_LANG, focus: PrepFocus = {}): string {
  const L = langName(lang);
  // No round picked: use the stage of the next logged interview with this company (Gmail invite or "+ Log Interview Time").
  const upcoming = listInterviews(folder).find((i) => Date.parse(i.endTime) > Date.now());
  const round = roundRules(focus.stage ?? upcoming?.stage, focus.interviewerNote);
  const lessons = summarizeActiveLearnings(folder).text;
  const x = prepInputs(folder, companyOverride);
  const cfg = readUserConfig();
  const name = candidateName(cfg);
  const skill = read(path.join(SKILL_DIR, "SKILL.md")).replace(/^---[\s\S]*?---\s*/, ""); // drop the YAML front matter
  const disciplines = read(path.join(SKILL_DIR, "references", "disciplines.md"));
  const example = read(path.join(SKILL_DIR, "assets", "example-backend.json"));
  return `You build an interactive interview prep workspace for ${name}, as structured JSON. The skill instructions below define the schema, the structure and the content rules. Follow them exactly.

How this run differs from the skill's workflow:
- You cannot search the web or ask questions. Build everything from the material in this message, in one pass. Never stop to ask.
- Company, product, stack and interviewer facts: only the job description below counts as verified. Anything else you know or infer about the company must be labeled as hypothesis (badge "hypothesis" or "mixed", 🔶), never presented as verified.
${round.rules}
- Do not write files or run scripts: reply with the JSON only (the app runs build.py for you).

Candidate facts are sacred:
- Every number, company, product, technology, date and outcome about ${name} comes from the CV sent to this company or the master CV below, with its original qualifiers ("helped", "estimated", "one customer"). Never invent, round up, merge unrelated results, or upgrade ownership.
- Align the stories and answers with the exact CV version sent to ${x.company} (the interviewer has it in front of them). Draw extra stories from the master CV only when they strengthen a card.
- Follow the candidate's own rules and guardrails in CLAUDE.md (positioning, anti-overclaiming, domain translation). Ignore its job-scouting, file-naming and asset-generation workflow sections.
- Gaps and objections: where the job asks for something the CVs don't show, add a card that handles it honestly (bridge to the closest real experience), never one that claims it.

Keep it crisp and scannable (it is read minutes before the interview, and the whole JSON must stay compact, roughly 4,000-7,000 tokens):
- Every text field is 1-3 short sentences. No walls of text, no repeated context across cards.
- STAR stories: one tight sentence each for situation, task, action and result, with the real number where the CV has one.
- Question rationales, hints and prep notes: one or two sentences. Spoken answers: 2-4 short paragraphs at most.
- Prefer fewer, sharper cards over many thin ones; stay inside the counts the skill sets.

<skill_instructions>
${skill}
</skill_instructions>

<disciplines_guide>
${disciplines}
</disciplines_guide>

<quality_bar_example note="A fictional backend example. Match its depth, tone and structure; never copy its facts.">
${example}
</quality_bar_example>

<candidate>
Name: ${name}
${cfg.linkedin_url ? `LinkedIn: ${cfg.linkedin_url}\n` : ""}${cfg.target_roles.length ? `Target roles: ${cfg.target_roles.join(", ")}\n` : ""}${cfg.tailoring.pillars.trim() ? `Positioning pillars:\n${cfg.tailoring.pillars.trim()}\n` : ""}</candidate>

${x.claudeMd.trim() ? `<candidate_rules source="CLAUDE.md">\n${x.claudeMd.trim()}\n</candidate_rules>\n\n` : ""}<cv_sent_to_company${x.cv ? ` file="${x.cv.file}"` : ""}>
${x.cv?.text.trim() || "(No tailored CV in this folder. Use the master CV.)"}
</cv_sent_to_company>

<master_cv note="The full knowledge bank of facts.">
${x.masterCv.trim()}
</master_cv>

<interview>
Company: ${x.company}
Role: ${x.title}
Application status: ${x.status}${x.appliedAt ? ` (applied ${x.appliedAt})` : ""}
Round: ${round.roundLine}
Interviewer: ${round.interviewerLine}
${upcoming ? `Scheduled: ${new Date(upcoming.startTime).toString()}\n` : ""}</interview>
${lessons ? `
<lessons_from_previous_interviews note="The candidate's own post-interview debriefs. Use them to shape this prep.">
${lessons}
</lessons_from_previous_interviews>

Lessons From Previous Interviews (apply them throughout the workspace):
- Address every recurring stumble with a concrete, prepared answer or STAR story, so the gap does not repeat.
- Reinforce the proven strengths: reuse the stories that landed and make them easy to reach.
- Adapt the emergency card and the readiness checklist to counter the recurring communication triggers (e.g. a "pause, answer in 3 points" cue for rambling; "lead with the number" for missing metrics).
- For a later round with the same company, build on what earlier rounds covered and on the planned focus; do not repeat ground already won.
- Never copy these notes verbatim as facts about the candidate's experience; facts still come only from the CVs.
` : ""}
<job_description>
${x.jobText}
</job_description>

Language: write the whole workspace (every title, card, spoken line, anchor, question, checklist item and term explanation) in natural, fluent ${L}, as a native speaker would say it in an interview, whatever language the job description or CVs are in. Keep standard English tech and product terms and acronyms exactly as they are, in Latin letters (AI, RAG, LLM, SaaS, API, B2B, OKRs, KPIs, plus company, product and tool names). Translate wording, never facts: every number, company, date and qualifier stays exactly as in the CVs.
Set meta.lang "${lang}" and meta.dir "${isRtl(lang) ? "rtl" : "ltr"}".
meta.id: a lowercase slug "<company>-<role>" using only a-z, 0-9 and "-".

Reply with only the complete JSON object inside one block, and nothing else:
<json>
{ ...the prep content JSON... }
</json>`;
}

/** Pull the JSON object out of an AI reply: <json> tags, a ``` fence, or the outermost {...}. */
export function parsePrepJson(reply: string): unknown {
  const tagged = reply.match(/<json>([\s\S]*?)(?:<\/json>|$)/i)?.[1];
  const fenced = reply.match(/```(?:json)?\s*\n([\s\S]*?)```/i)?.[1];
  let body = (tagged ?? fenced ?? reply).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("That reply has no JSON object. Copy the AI's whole answer (the part inside <json>…</json>) and paste it again.");
  body = body.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch (e) {
    throw new Error(`The JSON could not be read (${(e as Error).message}). Ask the AI to "reply with valid JSON only", then paste again.`);
  }
}

export class PrepValidationError extends Error {
  constructor(public problems: string[]) {
    super(`The prep content has ${problems.length} problem(s): ${problems.join("; ")}`);
  }
}

/**
 * Validate + build with interview_prep/scripts/build.py (project Python), in a temp dir first so a failed build never
 * replaces a working interview_prep.html. Then write <folder>/interview_prep.json + interview_prep.html.
 */
export async function buildPrep(folder: string, data: unknown, lang?: Lang): Promise<{ warnings: string[] }> {
  const dir = safeFolder(folder);
  // The chosen language decides meta.lang / meta.dir, whatever the AI wrote: the web workspace and InterviewHUD both
  // lay out the page from them (Hebrew -> right-to-left).
  const meta = (data as { meta?: Record<string, unknown> } | null)?.meta;
  if (lang && meta && typeof meta === "object") Object.assign(meta, { lang, dir: isRtl(lang) ? "rtl" : "ltr" });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cv-prep-"));
  try {
    const jsonPath = path.join(tmp, PREP_JSON);
    const htmlPath = path.join(tmp, PREP_HTML);
    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
    let out = "";
    try {
      out = (await run(pythonBin(), ["-I", BUILD_PY, jsonPath, htmlPath], { timeout: 60_000, maxBuffer: 5e6 })).stdout;
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string; message: string };
      const problems = (err.stdout ?? "").split("\n").filter((l) => l.startsWith("ERROR")).map((l) => l.replace(/^ERROR\s*/, ""));
      if (problems.length) throw new PrepValidationError(problems);
      throw new Error(`build.py failed: ${(err.stderr || err.message).trim().split("\n").pop()}`);
    }
    pinCooldownClock(folder); // writing into the folder bumps its mtime, which dates pre-tracker applications
    fs.copyFileSync(jsonPath, path.join(dir, PREP_JSON));
    fs.copyFileSync(htmlPath, path.join(dir, PREP_HTML));
    return { warnings: out.split("\n").filter((l) => l.startsWith("WARN")).map((l) => l.replace(/^WARN\s*/, "")) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Output budget: the JSON itself is ~4-7k tokens, but on Anthropic models adaptive thinking shares max_tokens, and on this
// long prompt it could use up 32k before the JSON finished ("max tokens reached"). 64k (as for CV tailoring) leaves ample
// room; OpenAI-compatible providers clamp it to their own cap in llm.ts. Medium effort keeps thinking proportionate.
const PREP_LLM = { maxTokens: 64000, effort: "medium", task: "interview_analysis" } as const;

/** Provider mode: generate, build, and on validation errors run ONE corrective pass with the exact problems. */
export async function generatePrep(folder: string, companyOverride?: string, lang: Lang = DEFAULT_LANG, focus: PrepFocus = {}) {
  const prompt = interviewPrepPrompt(folder, companyOverride, lang, focus);
  const first = await llmText({ prompt, ...PREP_LLM });
  try {
    return await buildPrep(folder, parsePrepJson(first), lang);
  } catch (e) {
    const problems = e instanceof PrepValidationError ? e.problems : [(e as Error).message];
    const fix = await llmText({
      prompt: `${prompt}\n\nYour previous reply (below) failed validation:\n${problems.map((p) => `- ${p}`).join("\n")}\n\n<previous_reply>\n${first}\n</previous_reply>\n\nReturn the corrected, complete JSON inside <json>...</json>. Fix exactly these problems and keep everything else.`,
      ...PREP_LLM,
    });
    return await buildPrep(folder, parsePrepJson(fix), lang);
  }
}

export function prepHtmlPath(folder: string): string | null {
  const file = path.join(safeFolder(folder), PREP_HTML);
  return fs.existsSync(file) ? file : null;
}
