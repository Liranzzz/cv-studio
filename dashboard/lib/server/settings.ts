import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { envWithLocal, readEnvLocal } from "./envLocal";
import { CV_DIR, readTracker } from "./folders";
import { aiSettings } from "./llm";
import { readUserConfig, type UserConfig } from "./userConfig";
import { pythonBin } from "./python";

export const MASTER_CV_PATH = path.join(CV_DIR, "Master_CV.md");
export const MASTER_CV_EXAMPLE_PATH = path.join(CV_DIR, "Master_CV.example.md");
const STYLE_CSS = path.join(CV_DIR, "style.css");

/** ATS-safe PDF fonts offered in Profile & Settings, with their CSS stacks. */
export const PDF_FONTS: Record<string, string> = {
  Arial: `"Arial", "Helvetica Neue", sans-serif`,
  Georgia: `Georgia, "Times New Roman", serif`,
  "Times New Roman": `"Times New Roman", Times, serif`,
  Verdana: `Verdana, Tahoma, sans-serif`,
};

/** "missing" | "template" (still the starter example) | "ok". */
export function masterCvState(): "missing" | "template" | "ok" {
  if (!fs.existsSync(MASTER_CV_PATH)) return "missing";
  const text = fs.readFileSync(MASTER_CV_PATH, "utf8");
  const example = fs.existsSync(MASTER_CV_EXAMPLE_PATH) ? fs.readFileSync(MASTER_CV_EXAMPLE_PATH, "utf8") : null;
  if (text.trim().length < 200 || (example && text.trim() === example.trim()) || /\bYOUR NAME\b|\[Your Name\]/i.test(text)) return "template";
  return "ok";
}

/** Email sync is on and usable: Gmail sign-in token present, or IMAP address + app password saved. */
export function emailConnected(cfg: UserConfig = readUserConfig()) {
  if (!cfg.email_enabled) return false;
  if (cfg.email_provider === "imap") {
    const env = readEnvLocal();
    return Boolean(env.EMAIL_ADDRESS && env.EMAIL_APP_PASSWORD);
  }
  return fs.existsSync(path.join(os.homedir(), ".gmail-mcp", "credentials.json"));
}

/** ATS boards a scan will query: harvested/seeded boards in _ats_watchlist.json not disabled, plus enabled custom ATS sources. */
export function activeBoardCount(cfg: UserConfig = readUserConfig()) {
  let boards: { ats: string; slug: string }[] = [];
  try {
    const data = JSON.parse(fs.readFileSync(path.join(CV_DIR, "_ats_watchlist.json"), "utf8"));
    boards = Array.isArray(data) ? data : (data.companies ?? []);
  } catch {
    /* first scan seeds it */
  }
  const disabled = new Set(cfg.job_sources.filter((s) => !s.enabled).map((s) => s.id.toLowerCase()));
  const ids = new Set(boards.map((b) => `${b.ats}:${String(b.slug).toLowerCase()}`).filter((id) => !disabled.has(id)));
  for (const s of cfg.job_sources) if (s.enabled && s.slug && ["greenhouse", "lever", "ashby", "workable", "comeet"].includes(s.type)) ids.add(s.id.toLowerCase());
  return ids.size;
}

/**
 * Essential setup is just 2 steps (Master CV, target roles): everything else is optional. AI always works (Manual
 * copy-paste mode needs no key) and job boards work without email. The extra fields feed Settings' status badges.
 */
export function onboardingStatus(cfg: UserConfig = readUserConfig()) {
  const ai = aiSettings();
  const steps = { masterCv: masterCvState() === "ok", targetRoles: cfg.target_roles.length > 0 };
  return {
    steps,
    complete: Object.values(steps).every(Boolean),
    masterCv: masterCvState(),
    ai: { connected: ai.hasKey && ai.provider !== "manual", manual: ai.provider === "manual" || !ai.hasKey, label: ai.label },
    email: { enabled: cfg.email_enabled, connected: emailConnected(cfg) },
    atsBoards: activeBoardCount(cfg),
    hasTracker: Object.keys(readTracker()).length > 0,
  };
}

/** Write the chosen PDF font and size into ~/CV/style.css (the html/body font-family and the body font-size). */
export function applyPdfStyle(pdf: UserConfig["pdf"]) {
  let css = fs.readFileSync(STYLE_CSS, "utf8");
  const stack = PDF_FONTS[pdf.font] ?? PDF_FONTS.Arial;
  css = css.replace(/(html,\s*body\s*\{[^}]*?font-family:\s*)[^;]+;/, `$1${stack};`);
  const size = Math.min(10, Math.max(8.5, Number(pdf.font_size_pt) || 9));
  css = css.replace(/(\nbody\s*\{[^}]*?font-size:\s*)[\d.]+pt;/, `$1${size}pt;`);
  fs.writeFileSync(STYLE_CSS, css);
}

/** Run a Python script in ~/CV that prints one JSON line (fetch_jobs.py --detect-source / --test-source, sync_gmail.py --test ...). */
export function runPythonJson<T>(script: string, args: string[], timeoutMs = 120_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const proc = spawn(pythonBin(), [path.join(CV_DIR, script), ...args], { cwd: CV_DIR, env: envWithLocal() });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`${script} timed out.`));
    }, timeoutMs);
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start python3: ${e.message}`));
    });
    proc.on("close", () => {
      clearTimeout(timer);
      const line = out.trim().split("\n").reverse().find((l) => l.trim().startsWith("{"));
      try {
        const data = JSON.parse(line ?? "");
        if (data.error && data.ok !== true) reject(new Error(data.error));
        else resolve(data as T);
      } catch {
        reject(new Error(err.trim().split("\n").pop() || `${script} returned no JSON.`));
      }
    });
  });
}
