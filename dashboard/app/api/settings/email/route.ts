import { writeEnvLocal } from "@/lib/server/envLocal";
import { runPythonJson } from "@/lib/server/settings";
import { updateUserConfig } from "@/lib/server/userConfig";

/** GET ?action=labels -> {labels} | (default) connection test via sync_gmail.py --test. */
export async function GET(req: Request) {
  const action = new URL(req.url).searchParams.get("action");
  try {
    if (action === "labels") return Response.json(await runPythonJson("sync_gmail.py", ["--labels"], 60_000));
    return Response.json(await runPythonJson("sync_gmail.py", ["--test"], 60_000));
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}

/** Save the email provider / label (user_config.json) and IMAP credentials (.env.local; empty password keeps the saved one). */
export async function PUT(req: Request) {
  const { enabled, provider, label, imap } = await req.json().catch(() => ({}));
  // {enabled} alone is the on/off toggle (email sync is optional).
  if (typeof enabled === "boolean" && provider === undefined) {
    updateUserConfig({ email_enabled: enabled });
    return Response.json({ ok: true, enabled });
  }
  if (provider !== "gmail_oauth" && provider !== "imap") return Response.json({ error: "provider must be gmail_oauth or imap" }, { status: 400 });
  updateUserConfig({ email_provider: provider, email_label: String(label || "INBOX").trim(), ...(typeof enabled === "boolean" ? { email_enabled: enabled } : {}) });
  if (imap && typeof imap === "object") {
    writeEnvLocal({
      EMAIL_IMAP_HOST: String(imap.host ?? "").trim(),
      EMAIL_IMAP_PORT: String(imap.port ?? "").trim(),
      EMAIL_ADDRESS: String(imap.address ?? "").trim(),
      ...(String(imap.password ?? "").trim() ? { EMAIL_APP_PASSWORD: String(imap.password).trim() } : {}),
    });
  }
  return Response.json({ ok: true });
}
