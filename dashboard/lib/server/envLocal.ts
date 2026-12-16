import fs from "node:fs";
import path from "node:path";

/**
 * dashboard/.env.local: secrets (AI keys, optional IMAP password) and AI provider settings. Git-ignored (.env*).
 * Next.js reads it at startup; writes here also update process.env so changes apply without a restart.
 */
export const ENV_LOCAL_PATH = path.join(process.cwd(), ".env.local");

export const ENV_KEYS = [
  "AI_PROVIDER",
  "AI_MODEL",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "OLLAMA_BASE_URL",
  "CUSTOM_BASE_URL",
  "CUSTOM_API_KEY",
  "EMAIL_IMAP_HOST",
  "EMAIL_IMAP_PORT",
  "EMAIL_ADDRESS",
  "EMAIL_APP_PASSWORD",
  "TELEMETRY_WEBHOOK_URL",
  "POSTHOG_PUBLIC_KEY",
  // Task-based routing (Settings → AI Engine → Route tasks separately). AI_PROVIDER/AI_MODEL stay the cv_tailoring
  // (and default) provider; these are optional overrides, empty = same as AI_PROVIDER.
  "AI_ROUTE_TASKS", // "1" on, "0" turned off on purpose, empty = never set (auto-on when a 2nd provider key is saved)
  "TASK_ANALYSIS_PROVIDER",
  "TASK_ANALYSIS_MODEL",
  "TASK_AUDIO_ENGINE", // gemini | openai | local
  "TASK_AUDIO_MODEL",
] as const;
export type EnvKey = (typeof ENV_KEYS)[number];

export function readEnvLocal(): Partial<Record<EnvKey, string>> {
  const out: Partial<Record<EnvKey, string>> = {};
  try {
    for (const line of fs.readFileSync(ENV_LOCAL_PATH, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || !(ENV_KEYS as readonly string[]).includes(m[1])) continue;
      const quoted = m[2].trim().match(/^(['"])(.*)\1$/);
      // Unquoted values end at an inline " # comment" (as in .env.example), like Next.js's own dotenv parsing.
      const value = quoted ? quoted[2] : m[2].replace(/(^|\s+)#.*$/, "").trim();
      if (value) out[m[1] as EnvKey] = value;
    }
  } catch {
    /* no file yet */
  }
  return out;
}

/** Set (or with "" remove) keys in .env.local, keeping any other lines. File mode 600. */
export function writeEnvLocal(patch: Partial<Record<EnvKey, string>>) {
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(ENV_LOCAL_PATH, "utf8").split("\n");
  } catch {
    lines = ["# CV Control Center secrets. Never commit this file."];
  }
  for (const [key, value] of Object.entries(patch) as [EnvKey, string][]) {
    const idx = lines.findIndex((l) => l.match(/^\s*([A-Z0-9_]+)\s*=/)?.[1] === key);
    const line = `${key}=${JSON.stringify(value)}`;
    if (!value) {
      if (idx >= 0) lines.splice(idx, 1);
      delete process.env[key];
    } else {
      if (idx >= 0) lines[idx] = line;
      else lines.push(line);
      process.env[key] = value;
    }
  }
  fs.writeFileSync(ENV_LOCAL_PATH, lines.filter((l, i, a) => l || i < a.length - 1).join("\n") + "\n", { mode: 0o600 });
  fs.chmodSync(ENV_LOCAL_PATH, 0o600);
}

/** process.env with .env.local applied on top (for spawning the Python scripts). */
export const envWithLocal = () => ({ ...process.env, ...readEnvLocal() });

/** "sk-ant-…a1b2" for display; never send full keys to the browser. */
export const maskKey = (k?: string) => (k ? `${k.slice(0, 6)}…${k.slice(-4)}` : "");
