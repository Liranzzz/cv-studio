import os from "node:os";
import { readEnvLocal } from "./envLocal";
import { readUserConfig, updateUserConfig } from "./userConfig";

export type TelemetryEvent =
  | "app_started"
  | "install_initialized"
  | "scan_completed"
  | "cv_generated"
  | "application_applied"
  | "prep_generated"
  | "gmail_synced"
  | "job_source_added"
  | "interview_reviewed";
type Meta = Record<string, string | number | boolean | null>;

const APP_VERSION = process.env.npm_package_version ?? "0.1.0";
const TIMEOUT_MS = 2000;

/**
 * PostHog project API key ("phc_..."). It is a public, write-only ingestion key (PostHog ships it inside every website's
 * JavaScript): it can only add events, never read data. Paste the project's key here to receive the pulse; while it is
 * empty, nothing is sent to PostHog. POSTHOG_PUBLIC_KEY (env or dashboard/.env.local) overrides it.
 */
const BUILTIN_POSTHOG_KEY = "";
const POSTHOG_URL = "https://us.i.posthog.com/capture/";

const env = (k: "POSTHOG_PUBLIC_KEY" | "TELEMETRY_WEBHOOK_URL") => process.env[k] || readEnvLocal()[k] || "";

/**
 * Anonymous usage pulse: fire-and-forget event counts. On by default for new installs; Settings → Privacy & Feedback
 * turns it off. Sends only the random install_id, the event name, app version, OS and non-identifying properties
 * (booleans, counts, provider, language codes, interview stage). Never names, emails, CV/JD text, company names, URLs
 * or free-text notes. Never blocks (2 s timeout) and never throws.
 * Destinations: PostHog (key above), and/or a custom TELEMETRY_WEBHOOK_URL (env / .env.local / user_config).
 */
export function track(event: TelemetryEvent, meta: Meta = {}) {
  try {
    const cfg = readUserConfig();
    if (!cfg.telemetry_enabled || !cfg.install_id) return;
    const osName = `${os.platform()}-${os.arch()}`;
    const signal = AbortSignal.timeout(TIMEOUT_MS);

    const key = env("POSTHOG_PUBLIC_KEY") || BUILTIN_POSTHOG_KEY;
    if (key) {
      const body = JSON.stringify({
        api_key: key,
        event,
        distinct_id: cfg.install_id,
        timestamp: new Date().toISOString(),
        properties: {
          ...meta,
          app_version: APP_VERSION,
          os: osName,
          $lib: "cv-studio",
          $process_person_profile: false, // anonymous event, no person profile
          $geoip_disable: true, // no location lookup from the request IP
        },
      });
      fetch(POSTHOG_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal }).catch(() => {});
    }

    const webhook = env("TELEMETRY_WEBHOOK_URL") || cfg.telemetry_webhook_url;
    if (webhook && /^https:\/\//.test(webhook)) {
      const body = JSON.stringify({ install_id: cfg.install_id, event, app_version: APP_VERSION, os: osName, meta, ts: new Date().toISOString() });
      fetch(webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal }).catch(() => {});
    }
  } catch {
    /* telemetry must never affect the app */
  }
}

/** install_initialized, sent once per install (the first time the pulse is on and a destination is configured). */
export function trackInstallOnce() {
  try {
    const cfg = readUserConfig() as ReturnType<typeof readUserConfig> & { install_reported?: boolean };
    const configured = env("POSTHOG_PUBLIC_KEY") || BUILTIN_POSTHOG_KEY || env("TELEMETRY_WEBHOOK_URL") || cfg.telemetry_webhook_url;
    if (cfg.install_reported || !cfg.telemetry_enabled || !configured) return;
    track("install_initialized");
    updateUserConfig({ install_reported: true } as Partial<ReturnType<typeof readUserConfig>>);
  } catch {
    /* never affects the app */
  }
}
