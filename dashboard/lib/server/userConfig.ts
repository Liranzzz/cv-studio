import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CV_DIR } from "./folders";
import { pythonBin } from "./python";
import { toLang, type Lang } from "../languages";

/** ~/CV/user_config.json (personal, git-ignored). Python reads the same file through ~/CV/cv_config.py. */
export const USER_CONFIG_PATH = path.join(CV_DIR, "user_config.json");

export type JobSource = {
  id: string;
  type: string;
  name?: string;
  url?: string;
  slug?: string;
  uid?: string;
  collection_id?: string;
  enabled: boolean;
  builtin?: boolean;
};

/** One real project / case study from the candidate's portfolio site, used as an outreach hook (never inside the CV). */
export type PortfolioHighlight = { title: string; company?: string; domain: string; summary: string; url?: string };

export type UserConfig = {
  install_id: string;
  telemetry_enabled: boolean;
  telemetry_webhook_url: string;
  feedback_repo_url: string;
  full_name: string;
  email: string;
  phone: string;
  linkedin_url: string;
  website: string; // shown as the bare domain in the CV contact line, e.g. "www.example.com"
  portfolio_highlights: PortfolioHighlight[]; // hooks for cover letters / outreach notes (see portfolioHookRule)
  target_roles: string[];
  negative_keywords: string[];
  excluded_companies: string[];
  years_experience: number | null;
  email_enabled: boolean; // optional feature, off for new installs
  scan_schedule?: { enabled: boolean; time: string; days: "daily" | "weekdays" }; // optional auto-scan (lib/server/schedule.ts)
  location_filter: string; // comma-separated places a job's location must mention; "" = anywhere
  email_provider: "gmail_oauth" | "imap";
  email_label: string;
  gmail_alerts_label: string;
  cv_language: Lang; // tailored CV, cover letter and outreach note (lib/languages.ts)
  prep_language: Lang; // Interview Prep brief
  pdf: { font: string; font_size_pt: number; word_min: number; word_max: number };
  tailoring: { pillars: string; forbidden_strings: string[]; custom_instructions: string; cover_letter_examples: string; outreach_examples: string };
  job_sources: JobSource[];
};

const DEFAULTS: Omit<UserConfig, "job_sources" | "target_roles" | "negative_keywords" | "excluded_companies"> = {
  install_id: "",
  telemetry_enabled: true, // anonymous pulse, on for new installs; Settings → Privacy & Feedback turns it off
  telemetry_webhook_url: "",
  feedback_repo_url: "",
  full_name: "",
  email: "",
  phone: "",
  linkedin_url: "",
  website: "",
  portfolio_highlights: [],
  years_experience: null,
  email_enabled: false,
  location_filter: "Israel",
  email_provider: "gmail_oauth",
  email_label: "INBOX",
  gmail_alerts_label: "Jobs_Alerts",
  cv_language: "en",
  prep_language: "en",
  pdf: { font: "Arial", font_size_pt: 9, word_min: 850, word_max: 1100 },
  tailoring: { pillars: "", forbidden_strings: [], custom_instructions: "", cover_letter_examples: "", outreach_examples: "" },
};

/** Create the file (python3 cv_config.py init) when missing. Returns true when it was created now. */
export function ensureUserConfig(): boolean {
  if (fs.existsSync(USER_CONFIG_PATH)) return false;
  try {
    const out = execFileSync(pythonBin(), [path.join(CV_DIR, "cv_config.py"), "init"], { cwd: CV_DIR, encoding: "utf8", timeout: 20_000 });
    return Boolean(JSON.parse(out.trim().split("\n").pop() ?? "{}").created);
  } catch {
    return false;
  }
}

export function readUserConfig(): UserConfig {
  ensureUserConfig();
  let data: Partial<UserConfig> = {};
  try {
    data = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8"));
  } catch {
    /* defaults */
  }
  return {
    ...DEFAULTS,
    target_roles: [],
    negative_keywords: [],
    excluded_companies: [],
    job_sources: [],
    ...data,
    cv_language: toLang(data.cv_language), // missing (older files) or hand-edited to something unknown -> English
    prep_language: toLang(data.prep_language),
    pdf: { ...DEFAULTS.pdf, ...(data.pdf ?? {}) },
    tailoring: { ...DEFAULTS.tailoring, ...(data.tailoring ?? {}) },
  } as UserConfig;
}

/** Shallow-merge top-level keys (and the pdf / tailoring objects) into user_config.json. */
export function updateUserConfig(patch: Partial<UserConfig>): UserConfig {
  const current = readUserConfig();
  const next: UserConfig = {
    ...current,
    ...patch,
    pdf: { ...current.pdf, ...(patch.pdf ?? {}) },
    tailoring: { ...current.tailoring, ...(patch.tailoring ?? {}) },
    install_id: current.install_id, // never changed from the UI
  };
  fs.writeFileSync(USER_CONFIG_PATH, JSON.stringify(next, null, 2) + "\n");
  return next;
}

/** "Liran Zehavi" -> used in prompts, file names and the cover letter signature. */
export const candidateName = (cfg = readUserConfig()) => cfg.full_name.trim() || "the candidate";

/** The deterministic CV contact line: phone | email | website | LinkedIn, from user_config.json only (empty parts skipped). */
export const contactLine = (cfg = readUserConfig()) =>
  [cfg.phone, cfg.email, cfg.website, cfg.linkedin_url].map((x) => x?.trim()).filter(Boolean).join(" | ");

/** Prompt block for cover letters and outreach notes: pick ONE portfolio project and invite the reader to the site. */
export function portfolioHookRule(cfg = readUserConfig()): string {
  const site = cfg.website.trim();
  const items = (cfg.portfolio_highlights ?? []).filter((h) => h?.title && h?.summary);
  if (!site || !items.length) return "";
  const list = items.map((h, i) => `${i + 1}. ${h.title}${h.company ? ` (${h.company})` : ""} [${h.domain}]: ${h.summary}`).join("\n");
  return `PORTFOLIO HOOK (${site}): choose the single portfolio item below that best matches this company's domain and pain, and add ONE concise, natural sentence inviting the reader to see it at ${site} (name the project, say why it is relevant, no marketing language). Use only the facts in the item; career facts still come from the master CV. If no item is relevant, skip the hook.
<portfolio_highlights>
${list}
</portfolio_highlights>`;
}
