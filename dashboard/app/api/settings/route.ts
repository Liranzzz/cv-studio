import { readEnvLocal, maskKey } from "@/lib/server/envLocal";
import { aiSettings, claudeBin, providerOptions } from "@/lib/server/llm";
import { PDF_FONTS, applyPdfStyle, onboardingStatus } from "@/lib/server/settings";
import { readUserConfig, updateUserConfig, type UserConfig } from "@/lib/server/userConfig";
import { isLang } from "@/lib/languages";

/** Everything Profile & Settings ⚙️ shows. Secrets are only ever returned masked. */
export async function GET() {
  const cfg = readUserConfig();
  const ai = aiSettings();
  const env = readEnvLocal();
  return Response.json({
    config: cfg,
    ai: { provider: ai.provider, label: ai.label, model: ai.model, baseURL: ai.baseURL, hasKey: ai.hasKey, maskedKey: maskKey(ai.key), providers: providerOptions(), claudeCliInstalled: claudeBin() !== null },
    email: {
      enabled: cfg.email_enabled,
      provider: cfg.email_provider,
      label: cfg.email_label,
      imap: { host: env.EMAIL_IMAP_HOST ?? "", port: env.EMAIL_IMAP_PORT ?? "", address: env.EMAIL_ADDRESS ?? "", hasPassword: Boolean(env.EMAIL_APP_PASSWORD) },
    },
    fonts: Object.keys(PDF_FONTS),
    onboarding: onboardingStatus(cfg),
  });
}

const LIST_KEYS = ["target_roles", "negative_keywords", "excluded_companies"] as const;

/** Save Profile & Settings fields into ~/CV/user_config.json (and the font into style.css). */
export async function PUT(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Partial<UserConfig>;
  const patch: Partial<UserConfig> = {};
  for (const k of ["full_name", "email", "phone", "linkedin_url", "email_label", "gmail_alerts_label", "feedback_repo_url", "location_filter"] as const) {
    if (typeof body[k] === "string") patch[k] = body[k]!.trim();
  }
  for (const k of LIST_KEYS) if (Array.isArray(body[k])) patch[k] = body[k]!.map((x) => String(x).trim()).filter(Boolean);
  for (const k of ["cv_language", "prep_language"] as const) {
    if (body[k] !== undefined) {
      if (!isLang(body[k])) return Response.json({ error: `Unsupported language: ${String(body[k])}` }, { status: 400 });
      patch[k] = body[k];
    }
  }
  if (typeof body.telemetry_enabled === "boolean") patch.telemetry_enabled = body.telemetry_enabled;
  if (body.email_provider === "gmail_oauth" || body.email_provider === "imap") patch.email_provider = body.email_provider;
  if (body.years_experience === null || typeof body.years_experience === "number") patch.years_experience = body.years_experience;
  if (body.linkedin_url && !/^https?:\/\//.test(body.linkedin_url)) return Response.json({ error: "LinkedIn URL must start with https://" }, { status: 400 });
  if (body.pdf) {
    const p = body.pdf;
    const min = Math.round(Number(p.word_min)), max = Math.round(Number(p.word_max));
    if (!(min >= 300 && max <= 2000 && min < max)) return Response.json({ error: "Word range must be like 850-1100 (min < max)." }, { status: 400 });
    patch.pdf = { font: PDF_FONTS[p.font] ? p.font : "Arial", font_size_pt: Math.min(10, Math.max(8.5, Number(p.font_size_pt) || 9)), word_min: min, word_max: max };
  }
  if (body.tailoring) {
    // Partial update: Settings saves these fields from different panes (AI Engine rules, Advanced voice examples).
    const t = body.tailoring;
    const next = { ...readUserConfig().tailoring };
    for (const k of ["pillars", "custom_instructions", "cover_letter_examples", "outreach_examples"] as const) if (typeof t[k] === "string") next[k] = t[k]!;
    if (Array.isArray(t.forbidden_strings)) next.forbidden_strings = t.forbidden_strings.map((x) => String(x).trim()).filter(Boolean);
    patch.tailoring = next;
  }
  const cfg = updateUserConfig(patch);
  if (patch.pdf) applyPdfStyle(cfg.pdf);
  return Response.json({ ok: true, config: cfg, onboarding: onboardingStatus(cfg) });
}
