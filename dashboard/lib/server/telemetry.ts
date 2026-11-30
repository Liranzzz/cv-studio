import os from "node:os";
import { readEnvLocal } from "./envLocal";
import { readUserConfig, updateUserConfig } from "./userConfig";

export type TelemetryEvent = "install_initialized" | "cv_generated" | "application_applied" | "gmail_synced" | "job_source_added";
type Meta = Record<string, string | number | boolean | null>;

const APP_VERSION = process.env.npm_package_version ?? "0.1.0";

/**
 * Anonymous usage pulse: fire-and-forget POST of {install_id, event, app_version, os, meta} to
 * TELEMETRY_WEBHOOK_URL (env / .env.local) or user_config.telemetry_webhook_url. No-op when the user turned
 * it off or no URL is set. Never blocks or throws. Meta must stay non-identifying (booleans, ATS type, counts):
 * no names, emails, CV text, company names or URLs.
 */
export function track(event: TelemetryEvent, meta: Meta = {}) {
  try {
    const cfg = readUserConfig();
    const url = process.env.TELEMETRY_WEBHOOK_URL || readEnvLocal().TELEMETRY_WEBHOOK_URL || cfg.telemetry_webhook_url;
    if (!cfg.telemetry_enabled || !url || !/^https:\/\//.test(url) || !cfg.install_id) return;
    const body = JSON.stringify({ install_id: cfg.install_id, event, app_version: APP_VERSION, os: `${os.platform()}-${os.arch()}`, meta, ts: new Date().toISOString() });
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(5000) }).catch(() => {});
  } catch {
    /* telemetry must never affect the app */
  }
}

/** install_initialized, sent once per install (the first time the pulse is on and an endpoint is configured). */
export function trackInstallOnce() {
  try {
    const cfg = readUserConfig() as ReturnType<typeof readUserConfig> & { install_reported?: boolean };
    const url = process.env.TELEMETRY_WEBHOOK_URL || readEnvLocal().TELEMETRY_WEBHOOK_URL || cfg.telemetry_webhook_url;
    if (cfg.install_reported || !cfg.telemetry_enabled || !url) return;
    track("install_initialized");
    updateUserConfig({ install_reported: true } as Partial<ReturnType<typeof readUserConfig>>);
  } catch {
    /* never affects the app */
  }
}
