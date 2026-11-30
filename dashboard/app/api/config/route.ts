import { onboardingStatus } from "@/lib/server/settings";
import { trackInstallOnce } from "@/lib/server/telemetry";
import { readUserConfig } from "@/lib/server/userConfig";

/** UI-facing bits of ~/CV/user_config.json (Profile & Settings ⚙️ edits the full file via /api/settings). */
export async function GET() {
  trackInstallOnce();
  const cfg = readUserConfig();
  return Response.json({
    linkedinUrl: /^https?:\/\//.test(cfg.linkedin_url) ? cfg.linkedin_url : "",
    feedbackRepoUrl: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(cfg.feedback_repo_url) && !/YOUR_GITHUB_USER/.test(cfg.feedback_repo_url) ? cfg.feedback_repo_url.replace(/\/$/, "") : "",
    fullName: cfg.full_name,
    onboarding: onboardingStatus(cfg),
  });
}
