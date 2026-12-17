import { IMPORT_EXT, saveImport, takeImport, type StereoChannels } from "@/lib/server/recorderImport";
import { MAX_UPLOAD_MB } from "@/lib/interviewReview";

/**
 * Desktop recorder → CV Studio hand-off.
 * POST multipart {audio, company?, jobId?, stereoChannels?: "left-interviewer" | "right-interviewer"}
 *   -> {importId, folder, recording, redirectUrl}: the audio is kept permanently in <CV_HOME>/<folder>/recordings/ (or
 *      <CV_HOME>/recordings/ when no job matches; `recording` is that path relative to CV_HOME). redirectUrl opens CV
 *      Studio on that job's Interview Review tab (or job selection) with ?importId=, which transcribes it automatically.
 * GET ?id=<importId> -> the audio (one time per import id; the recording itself is never deleted). Metadata in the
 *      X-Import-Meta header (URI-encoded JSON: fileName, company, folder, stereoChannels, recording).
 * The recorder is a local app, not a browser page, so proxy.ts's same-origin rule lets it in (loopback only).
 */
export const maxDuration = 120;

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, error: `Couldn't read the upload. Files over ${MAX_UPLOAD_MB} MB are not supported.` }, { status: 413 });
  }
  const audio = form.get("audio");
  if (!(audio instanceof File) || !audio.size) return Response.json({ ok: false, error: "No audio file received (field \"audio\")." }, { status: 400 });
  if (!IMPORT_EXT.test(audio.name)) return Response.json({ ok: false, error: "Unsupported file type. Use .wav, .m4a, .mp3 or .webm." }, { status: 415 });
  if (audio.size > MAX_UPLOAD_MB * 1024 * 1024) return Response.json({ ok: false, error: `This file is larger than ${MAX_UPLOAD_MB} MB.` }, { status: 413 });
  const sc = String(form.get("stereoChannels") ?? "");
  const stereoChannels: StereoChannels | null = sc === "left-interviewer" || sc === "right-interviewer" ? sc : null;
  try {
    const meta = await saveImport(audio, { company: String(form.get("company") ?? ""), jobId: String(form.get("jobId") ?? ""), stereoChannels });
    const q = new URLSearchParams({ tab: "studio", ...(meta.folder ? { folder: meta.folder, view: "review" } : {}), importId: meta.id });
    return Response.json({ ok: true, importId: meta.id, folder: meta.folder, recording: meta.recording, redirectUrl: `${new URL(req.url).origin}/?${q}` });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function GET(req: Request) {
  const hit = takeImport(new URL(req.url).searchParams.get("id") ?? "");
  if (!hit) return Response.json({ ok: false, error: "This recording was already imported. The audio is still in the job's recordings/ folder: drop it into Interview Review." }, { status: 404 });
  const { meta, audio } = hit;
  return new Response(new Uint8Array(audio), {
    headers: {
      "Content-Type": meta.mime,
      "Cache-Control": "no-store",
      "X-Import-Meta": encodeURIComponent(JSON.stringify({ fileName: meta.fileName, company: meta.company, folder: meta.folder, stereoChannels: meta.stereoChannels, recording: meta.recording })),
    },
  });
}
